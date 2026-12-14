import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { handleApiV1Request } from "@/lib/api-v1/dispatch";
import { API_V1_ENDPOINTS } from "@/lib/api-v1/registry";
import { generateId } from "@/lib/id";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { PersonalAccessTokenService } from "@/lib/services/personal-access-token-service";
import { RecentMovesService } from "@/lib/services/recent-moves-service";
import { TargetService } from "@/lib/services/target-service";
import { createTestDb } from "../test-utils";

const MONTH = "2026-03";

describe("/api/v1 monthly budgets and Targets", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let ownerId: string;

	beforeEach(() => {
		db = createTestDb();
		ownerId = generateId();
		db.insert(schema.user)
			.values({
				id: ownerId,
				name: "Paula Owner",
				email: "owner@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
	});

	function token(
		name = "Script",
		capability: "read" | "read_write" = "read_write",
	) {
		return new PersonalAccessTokenService(db).create(ownerId, {
			name,
			capability,
			scopeMode: "all_budgets",
			expiry: "never",
		}).secret;
	}

	function call(
		secret: string,
		method: string,
		path: string,
		body?: unknown,
	): Promise<Response> {
		return handleApiV1Request(
			db,
			API_V1_ENDPOINTS,
			new Request(`http://localhost/api/v1${path}`, {
				method,
				headers: { authorization: `Bearer ${secret}` },
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
		);
	}

	function revisionOf(budgetId: string): number {
		return (
			db
				.select({ revision: schema.budget.revision })
				.from(schema.budget)
				.where(eq(schema.budget.id, budgetId))
				.get()?.revision ?? -1
		);
	}

	function zeroBased() {
		const budget = new BudgetService(db).create(ownerId, { name: "ZB" });
		const categories = new CategoryService(db);
		const group = categories.createGroup(budget.id, { name: "Bills" });
		const rent = categories.createCategory(budget.id, group.id, {
			name: "Rent",
		});
		const food = categories.createCategory(budget.id, group.id, {
			name: "Food",
		});
		return { budget, group, rent, food };
	}

	function forecast() {
		const budget = new BudgetService(db).create(ownerId, {
			name: "FC",
			mode: "forecast",
		});
		// New Forecast Budgets plan in Flex Layout; these tests read Category rows.
		db.update(schema.budget)
			.set({ forecastLayout: "category" })
			.where(eq(schema.budget.id, budget.id))
			.run();
		const categories = new CategoryService(db);
		const group = categories.createGroup(budget.id, { name: "Bills" });
		const rent = categories.createCategory(budget.id, group.id, {
			name: "Rent",
		});
		return { budget, group, rent };
	}

	describe("a read_write token whose owner is a Viewer", () => {
		it("can't assign, plan or write Targets", async () => {
			const host = generateId();
			db.insert(schema.user)
				.values({
					id: host,
					name: "Host",
					email: "host@example.com",
					emailVerified: false,
					createdAt: new Date(),
					updatedAt: new Date(),
				})
				.run();
			const secret = token();
			const bills = new BudgetService(db).create(host, { name: "Shared" });
			const plan = new BudgetService(db).create(host, {
				name: "Shared forecast",
				mode: "forecast",
			});
			for (const { id } of [bills, plan]) {
				db.insert(schema.budgetMember)
					.values({
						id: generateId(),
						budgetId: id,
						userId: ownerId,
						role: "viewer",
					})
					.run();
			}
			const before = revisionOf(bills.id);

			const results = await Promise.all([
				call(secret, "PATCH", `/budgets/${bills.id}/months/${MONTH}`, {
					assignments: [{ category_id: "x", assigned: 1 }],
				}),
				call(secret, "PATCH", `/budgets/${plan.id}/months/${MONTH}`, {
					planned: [{ target: { kind: "flex_budget" }, amount: 1 }],
				}),
				call(secret, "POST", `/budgets/${bills.id}/targets`, {
					category_id: "x",
					cadence: "monthly",
					rollover_behavior: "set_aside",
					amount: 1,
				}),
			]);

			expect(results.map((response) => response.status)).toEqual([
				403, 403, 403,
			]);
			expect(revisionOf(bills.id)).toBe(before);
		});
	});

	describe("Zero-Based months", () => {
		it("assigns through PATCH and reads the month back with currency metadata", async () => {
			const { budget, rent, food } = zeroBased();
			const secret = token();

			const patched = await call(
				secret,
				"PATCH",
				`/budgets/${budget.id}/months/${MONTH}`,
				{
					assignments: [
						{ category_id: rent.id, assigned: 150000 },
						{ category_id: food.id, assigned: 40000 },
					],
				},
			);
			expect(patched.status).toBe(200);

			const response = await call(
				secret,
				"GET",
				`/budgets/${budget.id}/months/${MONTH}`,
			);
			expect(response.status).toBe(200);
			const body = await response.json();
			expect(body.revision).toBe(revisionOf(budget.id));
			expect(body.deleted_ids).toEqual([]);
			expect(body.data).toMatchObject({
				mode: "zero_based",
				month: MONTH,
				currency: "USD",
				minor_unit_exponent: 2,
			});
			expect(body.data.categories).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						category_id: rent.id,
						assigned: 150000,
						activity: 0,
						available: 150000,
					}),
					expect.objectContaining({ category_id: food.id, assigned: 40000 }),
				]),
			);
		});

		it("rejects Forecast plan fields on a Zero-Based Budget with 422 and leaves the revision unchanged", async () => {
			const { budget, rent } = zeroBased();
			const before = revisionOf(budget.id);

			const response = await call(
				token(),
				"PATCH",
				`/budgets/${budget.id}/months/${MONTH}`,
				{
					planned: [
						{
							target: { kind: "category", category_id: rent.id },
							amount: 1000,
						},
					],
				},
			);

			expect(response.status).toBe(422);
			expect((await response.json()).error.code).toBe("unprocessable_entity");
			expect(revisionOf(budget.id)).toBe(before);
		});

		it("applies nothing when one assignment names an unknown Category", async () => {
			const { budget, rent } = zeroBased();
			const before = revisionOf(budget.id);

			const response = await call(
				token(),
				"PATCH",
				`/budgets/${budget.id}/months/${MONTH}`,
				{
					assignments: [
						{ category_id: rent.id, assigned: 5000 },
						{ category_id: "missing", assigned: 5000 },
					],
				},
			);

			expect(response.status).toBe(404);
			expect(revisionOf(budget.id)).toBe(before);
		});

		it("rejects an empty PATCH, a duplicate Category and a malformed month with 400", async () => {
			const { budget, rent } = zeroBased();
			const secret = token();
			const path = `/budgets/${budget.id}/months/${MONTH}`;

			expect((await call(secret, "PATCH", path, {})).status).toBe(400);
			expect(
				(
					await call(secret, "PATCH", path, {
						assignments: [
							{ category_id: rent.id, assigned: 1 },
							{ category_id: rent.id, assigned: 2 },
						],
					})
				).status,
			).toBe(400);
			expect(
				(await call(secret, "GET", `/budgets/${budget.id}/months/2026-13`))
					.status,
			).toBe(400);
		});

		it("refuses a read-only token", async () => {
			const { budget, rent } = zeroBased();
			const response = await call(
				token("Reader", "read"),
				"PATCH",
				`/budgets/${budget.id}/months/${MONTH}`,
				{ assignments: [{ category_id: rent.id, assigned: 1 }] },
			);
			expect(response.status).toBe(403);
		});

		it("attributes an API assign to the token owner and the token, and a web assign to nobody's token", async () => {
			const { budget, rent } = zeroBased();

			await call(
				token("iPhone Shortcut"),
				"PATCH",
				`/budgets/${budget.id}/months/${MONTH}`,
				{ assignments: [{ category_id: rent.id, assigned: 20000 }] },
			);
			new BudgetGridService(db).assignMoney(
				budget.id,
				rent.id,
				MONTH,
				30000,
				ownerId,
			);

			const batches = new RecentMovesService(db).list(budget.id, ownerId);
			expect(batches).toHaveLength(2);
			const [web, api] = batches;
			expect(web).toMatchObject({
				actorUserId: ownerId,
				actorNameSnapshot: "Paula Owner",
				sourceTokenId: null,
				sourceTokenName: null,
			});
			expect(api).toMatchObject({
				actorUserId: ownerId,
				actorNameSnapshot: "Paula Owner",
				kind: "assign",
				sourceTokenName: "iPhone Shortcut",
			});
			expect(api.sourceTokenId).toEqual(expect.any(String));
		});

		it("syncs assignments with since_revision", async () => {
			const { budget, rent, food } = zeroBased();
			const secret = token();
			const path = `/budgets/${budget.id}/months/${MONTH}`;
			await call(secret, "PATCH", path, {
				assignments: [
					{ category_id: rent.id, assigned: 100 },
					{ category_id: food.id, assigned: 200 },
				],
			});
			const cursor = revisionOf(budget.id);

			await call(secret, "PATCH", path, {
				assignments: [{ category_id: food.id, assigned: 250 }],
			});
			const delta = await (
				await call(secret, "GET", `${path}?since_revision=${cursor}`)
			).json();

			expect(delta.revision).toBe(revisionOf(budget.id));
			expect(
				delta.data.categories.map(
					(c: { category_id: string }) => c.category_id,
				),
			).toEqual([food.id]);
			expect(delta.data.categories[0].assigned).toBe(250);
		});
	});

	describe("Forecast months", () => {
		const target = (categoryId: string) => ({
			kind: "category",
			category_id: categoryId,
		});

		it("plans through PATCH and reads Planned, Remaining and totals back", async () => {
			const { budget, rent } = forecast();
			const secret = token();

			const patched = await call(
				secret,
				"PATCH",
				`/budgets/${budget.id}/months/${MONTH}`,
				{ planned: [{ target: target(rent.id), amount: 120000 }] },
			);
			expect(patched.status).toBe(200);

			const body = await (
				await call(secret, "GET", `/budgets/${budget.id}/months/${MONTH}`)
			).json();
			expect(body.data).toMatchObject({
				mode: "forecast",
				month: MONTH,
				currency: "USD",
				minor_unit_exponent: 2,
				planned_expenses: 120000,
				left_to_budget: -120000,
			});
			expect(body.data.rows).toEqual([
				expect.objectContaining({
					target: target(rent.id),
					name: "Rent",
					planned: 120000,
					actual: 0,
					remaining: 120000,
					plan_entry_ids: [expect.any(String)],
				}),
			]);
		});

		it("plans the Flex Budget in the default Flex Layout", async () => {
			const budget = new BudgetService(db).create(ownerId, {
				name: "Flex",
				mode: "forecast",
			});
			const secret = token();
			const path = `/budgets/${budget.id}/months/${MONTH}`;

			const patched = await call(secret, "PATCH", path, {
				planned: [{ target: { kind: "flex_budget" }, amount: 90000 }],
			});

			expect(patched.status).toBe(200);
			const { data } = await patched.json();
			expect(data.layout).toBe("flex");
			expect(data.rows).toEqual([
				expect.objectContaining({
					target: { kind: "flex_budget" },
					planned: 90000,
				}),
			]);
		});

		it("rejects the same target twice in one PATCH with 400", async () => {
			const { budget, rent } = forecast();
			const response = await call(
				token(),
				"PATCH",
				`/budgets/${budget.id}/months/${MONTH}`,
				{
					planned: [
						{ target: target(rent.id), amount: 1 },
						{ target: target(rent.id), amount: 2 },
					],
				},
			);
			expect(response.status).toBe(400);
		});

		it("rejects Zero-Based assignments on a Forecast Budget with 422 and leaves the revision unchanged", async () => {
			const { budget, rent } = forecast();
			const before = revisionOf(budget.id);

			const response = await call(
				token(),
				"PATCH",
				`/budgets/${budget.id}/months/${MONTH}`,
				{ assignments: [{ category_id: rent.id, assigned: 1000 }] },
			);

			expect(response.status).toBe(422);
			expect(revisionOf(budget.id)).toBe(before);
		});

		it("applies a Planned change to later months only with apply_to_future", async () => {
			const { budget, rent } = forecast();
			const secret = token();
			await call(secret, "PATCH", `/budgets/${budget.id}/months/${MONTH}`, {
				planned: [
					{ target: target(rent.id), amount: 5000, apply_to_future: true },
				],
			});

			const later = await (
				await call(secret, "GET", `/budgets/${budget.id}/months/2026-06`)
			).json();
			expect(later.data.rows[0].planned).toBe(5000);
		});

		it("syncs changed plan rows and deleted plan entries with since_revision", async () => {
			const { budget, rent } = forecast();
			const secret = token();
			const path = `/budgets/${budget.id}/months/${MONTH}`;
			await call(secret, "PATCH", path, {
				planned: [{ target: target(rent.id), amount: 1000 }],
			});
			const cursor = revisionOf(budget.id);

			const quiet = await (
				await call(secret, "GET", `${path}?since_revision=${cursor}`)
			).json();
			expect(quiet.data.rows).toEqual([]);

			await call(secret, "PATCH", path, {
				planned: [{ target: target(rent.id), amount: 2000 }],
			});
			const delta = await (
				await call(secret, "GET", `${path}?since_revision=${cursor}`)
			).json();
			expect(delta.data.rows).toEqual([
				expect.objectContaining({ planned: 2000 }),
			]);
		});

		it("rejects a Planned change for a Category that does not exist", async () => {
			const { budget } = forecast();
			const response = await call(
				token(),
				"PATCH",
				`/budgets/${budget.id}/months/${MONTH}`,
				{ planned: [{ target: target("missing"), amount: 1 }] },
			);
			expect(response.status).toBe(404);
		});

		it("answers a planning read the same as the service", async () => {
			const { budget, rent } = forecast();
			new ForecastPlanningService(db).setPlanned(
				budget.id,
				{
					target: { kind: "category", categoryId: rent.id },
					month: MONTH,
					amount: 700,
				},
				"owner",
			);
			const body = await (
				await call(token(), "GET", `/budgets/${budget.id}/months/${MONTH}`)
			).json();
			expect(body.data.rows[0].planned).toBe(700);
		});
	});

	describe("Targets", () => {
		const monthly = (categoryId: string) => ({
			category_id: categoryId,
			cadence: "monthly",
			rollover_behavior: "set_aside",
			amount: 50000,
		});

		it("creates, reads and updates a Target", async () => {
			const { budget, rent } = zeroBased();
			const secret = token();

			const created = await call(
				secret,
				"POST",
				`/budgets/${budget.id}/targets`,
				monthly(rent.id),
			);
			expect(created.status).toBe(201);
			const { data } = await created.json();
			expect(data).toMatchObject({
				category_id: rent.id,
				cadence: "monthly",
				rollover_behavior: "set_aside",
				amount: 50000,
				currency: "USD",
				minor_unit_exponent: 2,
			});

			const patched = await call(
				secret,
				"PATCH",
				`/budgets/${budget.id}/targets/${data.id}`,
				{ amount: 65000, day_of_month: 5 },
			);
			expect(patched.status).toBe(200);
			expect((await patched.json()).data).toMatchObject({
				id: data.id,
				amount: 65000,
				day_of_month: 5,
				cadence: "monthly",
			});

			const list = await (
				await call(secret, "GET", `/budgets/${budget.id}/targets`)
			).json();
			expect(list.revision).toBe(revisionOf(budget.id));
			expect(list.data).toHaveLength(1);
			expect(list.data[0].amount).toBe(65000);
		});

		it("answers 409 when the Category already has a Target", async () => {
			const { budget, rent } = zeroBased();
			const secret = token();
			const path = `/budgets/${budget.id}/targets`;
			await call(secret, "POST", path, monthly(rent.id));
			const again = await call(secret, "POST", path, monthly(rent.id));
			expect(again.status).toBe(409);
		});

		it("rejects an invalid Target definition with 400", async () => {
			const { budget, rent } = zeroBased();
			const response = await call(
				token(),
				"POST",
				`/budgets/${budget.id}/targets`,
				{
					category_id: rent.id,
					cadence: "yearly",
					rollover_behavior: "set_aside",
					amount: 100,
				},
			);
			expect(response.status).toBe(400);
		});

		it("answers 404 for an unknown Target or Category", async () => {
			const { budget } = zeroBased();
			const secret = token();
			expect(
				(
					await call(secret, "PATCH", `/budgets/${budget.id}/targets/nope`, {
						amount: 1,
					})
				).status,
			).toBe(404);
			expect(
				(
					await call(
						secret,
						"POST",
						`/budgets/${budget.id}/targets`,
						monthly("nope"),
					)
				).status,
			).toBe(404);
		});

		it("rejects a Target on a Forecast Budget with 422 and leaves the revision unchanged", async () => {
			const { budget, rent } = forecast();
			const before = revisionOf(budget.id);
			const secret = token();

			const response = await call(
				secret,
				"POST",
				`/budgets/${budget.id}/targets`,
				monthly(rent.id),
			);
			expect(response.status).toBe(422);
			expect(revisionOf(budget.id)).toBe(before);

			const read = await call(secret, "GET", `/budgets/${budget.id}/targets`);
			expect(read.status).toBe(422);
		});

		it("honors start_month on PATCH, so a due date before the stored start can be fixed", async () => {
			const { budget, rent } = zeroBased();
			const secret = token();
			const created = await call(
				secret,
				"POST",
				`/budgets/${budget.id}/targets`,
				{
					category_id: rent.id,
					cadence: "yearly",
					rollover_behavior: "set_aside",
					amount: 120000,
					target_date: "2026-12-31",
					start_month: "2026-01",
				},
			);
			expect(created.status).toBe(201);
			const { data } = await created.json();
			const path = `/budgets/${budget.id}/targets/${data.id}`;

			const moved = await call(secret, "PATCH", path, {
				start_month: "2026-06",
			});
			expect(moved.status).toBe(200);
			expect((await moved.json()).data.start_month).toBe("2026-06");

			const early = await call(secret, "PATCH", path, {
				target_date: "2026-03-31",
			});
			expect(early.status).toBe(400);

			const both = await call(secret, "PATCH", path, {
				target_date: "2026-03-31",
				start_month: "2026-02",
			});
			expect(both.status).toBe(200);
			expect((await both.json()).data).toMatchObject({
				target_date: "2026-03-31",
				start_month: "2026-02",
			});

			const reset = await call(secret, "PATCH", path, {
				target_date: "2099-12-31",
				start_month: null,
			});
			expect(reset.status).toBe(200);
			expect((await reset.json()).data.start_month).toEqual(
				expect.stringMatching(/^\d{4}-\d{2}$/),
			);
		});

		it("answers 422 for a malformed Target body or a PATCH on a Forecast Budget, leaving the revision unchanged", async () => {
			const { budget, rent } = forecast();
			const secret = token();
			const before = revisionOf(budget.id);

			const malformed = await call(
				secret,
				"POST",
				`/budgets/${budget.id}/targets`,
				{
					category_id: rent.id,
					cadence: "yearly",
					rollover_behavior: "set_aside",
				},
			);
			const patch = await call(
				secret,
				"PATCH",
				`/budgets/${budget.id}/targets/anything`,
				{ amount: 5 },
			);

			expect(malformed.status).toBe(422);
			expect(patch.status).toBe(422);
			expect(revisionOf(budget.id)).toBe(before);
		});

		it("syncs Targets with since_revision, listing deleted ones in deleted_ids", async () => {
			const { budget, rent, food } = zeroBased();
			const secret = token();
			const targets = new TargetService(db);
			const input = {
				cadence: "monthly",
				rolloverBehavior: "set_aside",
				amount: 100,
			} as const;
			const rentTarget = targets.upsert(budget.id, rent.id, input, "owner");
			targets.upsert(budget.id, food.id, input, "owner");
			const cursor = revisionOf(budget.id);

			targets.upsert(budget.id, food.id, { ...input, amount: 300 }, "owner");
			targets.delete(budget.id, rent.id, "owner");

			const delta = await (
				await call(
					secret,
					"GET",
					`/budgets/${budget.id}/targets?since_revision=${cursor}`,
				)
			).json();
			expect(delta.data).toHaveLength(1);
			expect(delta.data[0]).toMatchObject({
				category_id: food.id,
				amount: 300,
			});
			expect(delta.deleted_ids).toEqual([rentTarget.id]);
		});
	});
});

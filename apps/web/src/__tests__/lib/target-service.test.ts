import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { UpsertTargetInput } from "@/lib/contracts/planning";
import { AutoAssignService } from "@/lib/services/auto-assign-service";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { BudgetService } from "@/lib/services/budget-service";
import { TargetService } from "@/lib/services/target-service";
import { createTestDb } from "../test-utils";

describe("TargetService", () => {
	let db: ReturnType<typeof createTestDb>;
	let service: TargetService;
	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({
				id: "u",
				name: "User",
				email: "u@example.com",
				emailVerified: false,
			})
			.run();
		db.insert(schema.budget)
			.values([
				{ id: "b", name: "Budget", createdBy: "u" },
				{ id: "other", name: "Other", createdBy: "u" },
			])
			.run();
		db.insert(schema.categoryGroup)
			.values({ id: "g", budgetId: "b", name: "Group" })
			.run();
		db.insert(schema.category)
			.values({ id: "c", groupId: "g", name: "Category" })
			.run();
		service = new TargetService(db);
	});
	it("upserts and deletes within the budget", () => {
		const first = service.upsert("b", "c", { type: "balance", amount: 100 });
		expect(service.upsert("b", "c", { type: "balance", amount: 200 })).toEqual({
			...first,
			amount: 200,
		});
		expect(service.list("other")).toEqual([]);
		expect(() =>
			service.upsert("other", "c", { type: "balance", amount: 300 }),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() => service.delete("other", "c")).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(service.list("b")).toEqual([{ ...first, amount: 200 }]);
		service.delete("b", "c");
		expect(service.list("b")).toEqual([]);
	});
	it.each([
		{ type: "unknown" },
		{ amount: -1 },
		{ amount: Number.MAX_SAFE_INTEGER + 1 },
		{ targetDate: "2025-02-29" },
		{ monthlyContribution: 0.5 },
	])("rejects invalid input %o", (patch) => {
		const input = {
			type: "balance",
			amount: 100,
			...patch,
		} as UpsertTargetInput;
		expect(() => service.upsert("b", "c", input)).toThrow(
			expect.objectContaining({ status: 400 }),
		);
		expect(service.list("b")).toEqual([]);
	});
	it("clears targetDate and monthlyContribution to null", () => {
		const first = service.upsert("b", "c", {
			type: "debt_payoff",
			amount: 500,
			targetDate: "2028-02-29",
			monthlyContribution: 100,
		});
		expect(first).toMatchObject({
			targetDate: "2028-02-29",
			monthlyContribution: 100,
		});
		const cleared = { ...first, targetDate: null, monthlyContribution: null };
		expect(service.upsert("b", "c", cleared)).toEqual(cleared);
		expect(service.list("b")).toEqual([cleared]);
	});
	it.each([
		["set_aside", 800],
		["refill_up_to", 500],
		["have_balance", 750],
	] as const)(
		"shares the %s Monthly requirement between grid and Underfunded Auto-Assign",
		(rolloverBehavior, shortfall) => {
			db.insert(schema.budgetMember)
				.values({ id: "member", budgetId: "b", userId: "u", role: "owner" })
				.run();
			db.insert(schema.financialAccount)
				.values({
					id: "bank",
					budgetId: "b",
					name: "Checking",
					type: "checking",
				})
				.run();
			db.insert(schema.transaction)
				.values([
					{
						id: "dec-spend",
						accountId: "bank",
						categoryId: "c",
						date: "2025-12-01",
						amount: -500,
					},
					{
						id: "jan-spend",
						accountId: "bank",
						categoryId: "c",
						date: "2026-01-01",
						amount: -400,
					},
					{
						id: "feb-spend",
						accountId: "bank",
						categoryId: "c",
						date: "2026-02-01",
						amount: -250,
					},
				])
				.run();
			const grid = new BudgetGridService(db);
			grid.assignMoney("b", "c", "2026-01", 700, "u");
			grid.assignMoney("b", "c", "2026-02", 200, "u");
			service.upsert(
				"b",
				"c",
				{ cadence: "monthly", rolloverBehavior, amount: 1000, dayOfMonth: 31 },
				"owner",
			);

			expect(
				grid.getGridData("b", "2026-02").groups[0].categories[0],
			).toMatchObject({
				available: 250,
				plan: {
					needed: shortfall,
					targetProgress: { baseline: 1000, shortfall, dueDate: "2026-02-28" },
				},
			});
			expect(
				new AutoAssignService(db).preview("b", "2026-02", "underfunded", ["c"]),
			).toMatchObject({ totalChange: shortfall });
		},
	);

	it("shares the Yearly requirement before, at, and after a leap-day due date", () => {
		db.insert(schema.budgetMember)
			.values({ id: "member", budgetId: "b", userId: "u", role: "owner" })
			.run();
		const grid = new BudgetGridService(db);
		grid.assignMoney("b", "c", "2028-01", 200, "u");
		grid.assignMoney("b", "c", "2028-02", 1000, "u");
		service.upsert("b", "c", {
			cadence: "yearly",
			rolloverBehavior: "set_aside",
			amount: 1200,
			startMonth: "2028-01",
			targetDate: "2028-02-29",
		});
		expect(new TargetService(db).list("b")[0]).toMatchObject({
			startMonth: "2028-01",
			targetDate: "2028-02-29",
			nextResetDate: "2028-03-01",
		});
		const autoAssign = new AutoAssignService(db);
		for (const [month, baseline, shortfall, dueDate, nextResetDate] of [
			["2028-01", 600, 400, "2028-02-29", "2028-03-01"],
			["2028-02", 1000, 0, "2028-02-29", "2028-03-01"],
			["2028-03", 100, 100, "2029-02-28", "2029-03-01"],
			["2032-02", 1200, 1200, "2032-02-29", "2032-03-01"],
		] as const) {
			expect(
				grid.getGridData("b", month).groups[0].categories[0].plan,
			).toMatchObject({
				target: { nextResetDate },
				targetProgress: { baseline, shortfall, dueDate },
				needed: shortfall,
			});
			expect(
				autoAssign.preview("b", month, "underfunded", ["c"]),
			).toMatchObject({
				totalChange: shortfall,
			});
		}
		expect(
			grid.getGridData("b", "2027-12").groups[0].categories[0].plan,
		).toMatchObject({
			targetProgress: null,
			needed: 0,
		});
	});

	it("refills a Custom Target every three months from the Available carried into each cycle", () => {
		db.insert(schema.budgetMember)
			.values({ id: "member", budgetId: "b", userId: "u", role: "owner" })
			.run();
		db.insert(schema.financialAccount)
			.values({ id: "bank", budgetId: "b", name: "Checking", type: "checking" })
			.run();
		db.insert(schema.transaction)
			.values({
				id: "spend",
				accountId: "bank",
				categoryId: "c",
				date: "2026-02-10",
				amount: -400,
			})
			.run();
		const grid = new BudgetGridService(db);
		grid.assignMoney("b", "c", "2025-12", 300, "u");
		grid.assignMoney("b", "c", "2026-01", 250, "u");
		grid.assignMoney("b", "c", "2026-03", 350, "u");
		service.upsert("b", "c", {
			cadence: "custom",
			rolloverBehavior: "refill_up_to",
			amount: 900,
			startMonth: "2026-01",
			targetDate: "2026-03-31",
			intervalCount: 3,
			intervalUnit: "months",
		});
		const autoAssign = new AutoAssignService(db);
		for (const [month, baseline, shortfall, dueDate, nextResetDate] of [
			["2026-01", 200, 0, "2026-03-31", "2026-04-01"],
			["2026-02", 175, 175, "2026-03-31", "2026-04-01"],
			["2026-03", 350, 0, "2026-03-31", "2026-04-01"],
			["2026-04", 134, 134, "2026-06-30", "2026-07-01"],
			["2026-11", 200, 200, "2026-12-31", "2027-01-01"],
		] as const) {
			expect(
				grid.getGridData("b", month).groups[0].categories[0].plan,
			).toMatchObject({
				target: { nextResetDate },
				targetProgress: { baseline, shortfall, dueDate },
				needed: shortfall,
			});
			expect(
				autoAssign.preview("b", month, "underfunded", ["c"]).totalChange,
			).toBe(shortfall);
		}
	});

	it("uses live Available for a Have a Balance one-time Custom Target but stops after the due month", () => {
		db.insert(schema.budgetMember)
			.values({ id: "member", budgetId: "b", userId: "u", role: "owner" })
			.run();
		db.insert(schema.financialAccount)
			.values({ id: "bank", budgetId: "b", name: "Checking", type: "checking" })
			.run();
		db.insert(schema.transaction)
			.values({
				id: "spend",
				accountId: "bank",
				categoryId: "c",
				date: "2026-02-10",
				amount: -100,
			})
			.run();
		const grid = new BudgetGridService(db);
		grid.assignMoney("b", "c", "2026-01", 350, "u");
		grid.assignMoney("b", "c", "2026-02", 550, "u");
		service.upsert("b", "c", {
			cadence: "custom",
			rolloverBehavior: "have_balance",
			amount: 900,
			startMonth: "2026-01",
			targetDate: "2026-02-10",
		});
		expect(service.list("b")[0]).toMatchObject({
			intervalCount: null,
			intervalUnit: null,
			nextResetDate: null,
		});
		expect(
			grid.getGridData("b", "2026-02").groups[0].categories[0].plan,
		).toMatchObject({
			targetProgress: { baseline: 550, shortfall: 100, dueDate: "2026-02-10" },
		});
		const autoAssign = new AutoAssignService(db);
		expect(
			autoAssign.preview("b", "2026-02", "underfunded", ["c"]).totalChange,
		).toBe(100);
		for (const month of ["2026-03", "2027-02"]) {
			expect(
				grid.getGridData("b", month).groups[0].categories[0].plan,
			).toMatchObject({
				targetProgress: null,
				needed: 0,
			});
			expect(
				autoAssign.preview("b", month, "underfunded", ["c"]).items,
			).toEqual([]);
		}
	});

	it("preserves Yearly and every-two-years Custom Targets in a same-mode Fresh Start", () => {
		db.insert(schema.budgetMember)
			.values({ id: "member", budgetId: "b", userId: "u", role: "owner" })
			.run();
		db.insert(schema.category)
			.values({ id: "annual", groupId: "g", name: "Annual" })
			.run();
		const yearly = service.upsert("b", "annual", {
			cadence: "yearly",
			rolloverBehavior: "set_aside",
			amount: 1200,
			startMonth: "2028-01",
			targetDate: "2028-02-29",
		});
		const custom = service.upsert("b", "c", {
			cadence: "custom",
			rolloverBehavior: "refill_up_to",
			amount: 2400,
			startMonth: "2028-01",
			targetDate: "2028-02-29",
			intervalCount: 2,
			intervalUnit: "years",
		});
		const fresh = new BudgetService(db).freshStart("u", "b", {
			name: "Fresh",
			month: "2028-03",
		});
		const [clonedCustom, clonedYearly] = service
			.list(fresh.id)
			.sort((a, b) => a.cadence.localeCompare(b.cadence));
		for (const [original, clone] of [
			[yearly, clonedYearly],
			[custom, clonedCustom],
		]) {
			expect(clone).toEqual({
				...original,
				id: clone.id,
				categoryId: clone.categoryId,
			});
			expect(clone.id).not.toBe(original.id);
			expect(clone.categoryId).not.toBe(original.categoryId);
		}
		const grid = new BudgetGridService(db);
		for (const [month, dueDate, nextResetDate, baseline] of [
			["2028-03", "2030-02-28", "2030-03-01", 100],
			["2030-02", "2030-02-28", "2030-03-01", 2400],
			["2030-03", "2032-02-29", "2032-03-01", 100],
		] as const) {
			const plan = grid
				.getGridData(fresh.id, month)
				.groups.flatMap((group) => group.categories)
				.find((category) => category.id === clonedCustom.categoryId)?.plan;
			expect(plan).toMatchObject({
				target: { nextResetDate },
				targetProgress: { baseline, dueDate },
			});
		}
	});

	it("keeps a Custom Target's funding start across edits and rejects invalid changes atomically", () => {
		const input = {
			cadence: "custom",
			rolloverBehavior: "set_aside",
			amount: 2400,
			startMonth: "2028-01",
			targetDate: "2028-02-29",
			intervalCount: 2,
			intervalUnit: "years",
		} as const;
		expect(() => service.upsert("b", "c", input, "viewer")).toThrow(
			expect.objectContaining({ status: 403 }),
		);
		const original = service.upsert("b", "c", input, "editor");
		for (const patch of [
			{ targetDate: "2027-02-29" },
			{ targetDate: "2027-12-31" },
			{ startMonth: "2028-13" },
			{ intervalCount: 0 },
			{ intervalCount: -1 },
			{ intervalCount: 1.5 },
			{ intervalUnit: "weeks" },
			{ intervalUnit: null },
			{ intervalCount: null },
		]) {
			expect(() =>
				service.upsert(
					"b",
					"c",
					{ ...input, amount: 3000, ...patch },
					"editor",
				),
			).toThrow(expect.objectContaining({ status: 400 }));
		}
		expect(service.list("b")).toEqual([original]);
		expect(
			service.upsert(
				"b",
				"c",
				{ ...input, amount: 3000, startMonth: "2028-03" },
				"owner",
			),
		).toEqual({ ...original, amount: 3000 });
	});

	it("denies Viewer writes and keeps the saved Target intact after invalid edits", () => {
		const input = {
			cadence: "monthly",
			rolloverBehavior: "set_aside",
			amount: 1000,
			dayOfMonth: 12,
		} as const;
		expect(() => service.upsert("b", "c", input, "viewer")).toThrow(
			expect.objectContaining({ status: 403 }),
		);
		expect(service.list("b")).toEqual([]);
		const original = service.upsert("b", "c", input, "editor");
		expect(() =>
			service.upsert(
				"b",
				"c",
				{ ...input, dayOfMonth: 32, amount: 2000 },
				"editor",
			),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(() => service.delete("b", "c", "viewer")).toThrow(
			expect.objectContaining({ status: 403 }),
		);
		expect(service.list("b")).toEqual([original]);
		expect(
			service.upsert("b", "c", { ...input, dayOfMonth: null }, "owner"),
		).toMatchObject({ id: original.id, dayOfMonth: null });
	});

	it("rejects upsert and delete with 422 on Forecast Mode budgets", () => {
		db.insert(schema.budget)
			.values({ id: "f", name: "Forecast", mode: "forecast", createdBy: "u" })
			.run();
		db.insert(schema.categoryGroup)
			.values({ id: "fg", budgetId: "f", name: "Bills", kind: "expense" })
			.run();
		db.insert(schema.category)
			.values({ id: "fc", groupId: "fg", name: "Rent" })
			.run();
		expect(() =>
			service.upsert("f", "fc", { type: "monthly_funding", amount: 150000 }),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(() =>
			service.upsert("f", "fc", {
				cadence: "custom",
				rolloverBehavior: "refill_up_to",
				amount: 100,
				targetDate: "2028-02-29",
				startMonth: "2028-01",
			}),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(() => service.delete("f", "fc")).toThrow(
			expect.objectContaining({ status: 422 }),
		);
		expect(service.list("f")).toEqual([]);
	});
});

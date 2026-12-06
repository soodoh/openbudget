import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import { CategoryService } from "@/lib/services/category-service";
import { createTestDb } from "../test-utils";

describe("/api/budgets routes", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		userId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "API User",
				email: "api@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
	});

	async function loadHandlers(
		initialRole: "owner" | "editor" | "viewer" = "owner",
	) {
		let currentRole: "owner" | "editor" | "viewer" = initialRole;
		const requireSession = vi.fn(async () => ({ user: { id: userId } }));
		const requireBudgetAccess = vi.fn(
			async (
				_request: Request,
				_budgetId: string,
				minRole: "owner" | "editor" | "viewer" = "viewer",
			) => {
				const rank = { viewer: 0, editor: 1, owner: 2 };
				if (rank[currentRole] < rank[minRole]) {
					throw Response.json({ error: "Forbidden" }, { status: 403 });
				}
				return {
					user: { id: userId },
					budgetRole: currentRole,
				};
			},
		);
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireSession,
			requireBudgetAccess,
		}));

		const budgetsRoute = await import("@/routes/api/budgets/index");
		const budgetDetailRoute = await import("@/routes/api/budgets/$budgetId");
		const indexHandlers = budgetsRoute.Route.options.server?.handlers;
		const detailHandlers = budgetDetailRoute.Route.options.server?.handlers;
		if (
			!indexHandlers ||
			typeof indexHandlers === "function" ||
			!detailHandlers ||
			typeof detailHandlers === "function"
		) {
			throw new Error("Missing route handlers");
		}
		const listHandler = indexHandlers.GET;
		const createHandler = indexHandlers.POST;
		const detailHandler = detailHandlers.GET;
		const patchHandler = detailHandlers.PATCH;
		if (
			typeof listHandler !== "function" ||
			typeof createHandler !== "function" ||
			typeof detailHandler !== "function" ||
			typeof patchHandler !== "function"
		) {
			throw new Error("Missing GET/POST/PATCH budget handlers");
		}
		return {
			listHandler,
			createHandler,
			detailHandler,
			patchHandler,
			setRole: (role: "owner" | "editor" | "viewer") => {
				currentRole = role;
			},
			requireSession,
			requireBudgetAccess,
		};
	}

	it("persists mode and timezone on POST and returns them on list and detail GET", async () => {
		const { listHandler, createHandler, detailHandler } = await loadHandlers();

		const defaultRes = await createHandler({
			request: new Request("http://localhost/api/budgets", {
				method: "POST",
				body: JSON.stringify({ name: "Default ZB" }),
			}),
		} as Parameters<typeof createHandler>[0]);
		if (!(defaultRes instanceof Response)) throw new Error("Expected Response");
		expect(defaultRes.status).toBe(201);
		const defaultCreated = await defaultRes.json();
		expect(defaultCreated).toMatchObject({
			name: "Default ZB",
			mode: "zero_based",
			timezone: "UTC",
		});

		const forecastRes = await createHandler({
			request: new Request("http://localhost/api/budgets", {
				method: "POST",
				body: JSON.stringify({
					name: "London Forecast",
					currency: "GBP",
					mode: "forecast",
					timezone: "Europe/London",
					template: "standard",
				}),
			}),
		} as Parameters<typeof createHandler>[0]);
		if (!(forecastRes instanceof Response))
			throw new Error("Expected Response");
		expect(forecastRes.status).toBe(201);
		const forecastCreated = await forecastRes.json();
		expect(forecastCreated).toMatchObject({
			name: "London Forecast",
			currency: "GBP",
			mode: "forecast",
			timezone: "Europe/London",
		});

		const groups = new CategoryService(db).listGroupsWithCategories(
			forecastCreated.id,
		);
		expect(groups.map((g) => ({ name: g.name, kind: g.kind }))).toEqual([
			{ name: "Income", kind: "income" },
			{ name: "Bills & Housing", kind: "expense" },
			{ name: "Everyday Spending", kind: "expense" },
			{ name: "Non-Monthly & Sinking Funds", kind: "expense" },
		]);

		const listRes = await listHandler({
			request: new Request("http://localhost/api/budgets"),
		} as Parameters<typeof listHandler>[0]);
		if (!(listRes instanceof Response)) throw new Error("Expected Response");
		expect(listRes.status).toBe(200);
		expect(await listRes.json()).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					id: defaultCreated.id,
					mode: "zero_based",
					timezone: "UTC",
				}),
				expect.objectContaining({
					id: forecastCreated.id,
					mode: "forecast",
					timezone: "Europe/London",
				}),
			]),
		);

		const detailRes = await detailHandler({
			request: new Request(
				`http://localhost/api/budgets/${forecastCreated.id}`,
			),
			params: { budgetId: forecastCreated.id },
		} as Parameters<typeof detailHandler>[0]);
		if (!(detailRes instanceof Response)) throw new Error("Expected Response");
		expect(detailRes.status).toBe(200);
		expect(await detailRes.json()).toMatchObject({
			id: forecastCreated.id,
			mode: "forecast",
			timezone: "Europe/London",
		});
	});

	it("rejects invalid mode and invalid IANA timezone with 400", async () => {
		const { createHandler } = await loadHandlers();

		for (const payload of [
			{ name: "Bad Mode", mode: "hybrid" },
			{ name: "Bad TZ", timezone: "Mars/Olympus" },
			{ name: "Empty TZ", timezone: "" },
			{ name: "Offset TZ", timezone: "+02:00" },
		]) {
			const res = await createHandler({
				request: new Request("http://localhost/api/budgets", {
					method: "POST",
					body: JSON.stringify(payload),
				}),
			} as Parameters<typeof createHandler>[0]);
			if (!(res instanceof Response)) throw new Error("Expected Response");
			expect(res.status).toBe(400);
		}
	});

	it("rejects PATCH mode mutation with 422 for every role and leaves stored mode unchanged", async () => {
		const { createHandler, detailHandler, patchHandler, setRole } =
			await loadHandlers();

		const createRes = await createHandler({
			request: new Request("http://localhost/api/budgets", {
				method: "POST",
				body: JSON.stringify({
					name: "Immutable Budget",
					mode: "zero_based",
					timezone: "UTC",
				}),
			}),
		} as Parameters<typeof createHandler>[0]);
		if (!(createRes instanceof Response)) throw new Error("Expected Response");
		const created = (await createRes.json()) as { id: string };

		for (const role of ["owner", "editor", "viewer"] as const) {
			setRole(role);
			for (const payload of [
				{ mode: "forecast" },
				{ mode: "zero_based" },
				{ mode: "invalid" },
				{ mode: null },
				{ name: "Renamed", mode: "forecast" },
			]) {
				const res = await patchHandler({
					request: new Request(`http://localhost/api/budgets/${created.id}`, {
						method: "PATCH",
						body: JSON.stringify(payload),
					}),
					params: { budgetId: created.id },
				} as Parameters<typeof patchHandler>[0]);
				if (!(res instanceof Response)) throw new Error("Expected Response");
				expect(res.status).toBe(422);
			}
		}

		setRole("owner");
		const detailRes = await detailHandler({
			request: new Request(`http://localhost/api/budgets/${created.id}`),
			params: { budgetId: created.id },
		} as Parameters<typeof detailHandler>[0]);
		if (!(detailRes instanceof Response)) throw new Error("Expected Response");
		expect(await detailRes.json()).toMatchObject({
			id: created.id,
			name: "Immutable Budget",
			mode: "zero_based",
			timezone: "UTC",
		});
	});

	it("lets Owners and Editors set or clear Reference Monthly Income and rejects invalid or forbidden updates atomically", async () => {
		const { createHandler, detailHandler, patchHandler, setRole } =
			await loadHandlers();
		async function create(mode: "zero_based" | "forecast") {
			const res = await createHandler({
				request: new Request("http://localhost/api/budgets", {
					method: "POST",
					body: JSON.stringify({ name: "Household", mode }),
				}),
			} as Parameters<typeof createHandler>[0]);
			if (!(res instanceof Response)) throw new Error("Expected Response");
			return ((await res.json()) as { id: string }).id;
		}
		async function patch(budgetId: string, input: object) {
			const res = await patchHandler({
				request: new Request(`http://localhost/api/budgets/${budgetId}`, {
					method: "PATCH",
					body: JSON.stringify(input),
				}),
				params: { budgetId },
			} as Parameters<typeof patchHandler>[0]);
			if (!(res instanceof Response)) throw new Error("Expected Response");
			return res;
		}
		async function read(budgetId: string) {
			const res = await detailHandler({
				request: new Request(`http://localhost/api/budgets/${budgetId}`),
				params: { budgetId },
			} as Parameters<typeof detailHandler>[0]);
			if (!(res instanceof Response)) throw new Error("Expected Response");
			return res.json();
		}
		const zeroBased = await create("zero_based");
		const forecast = await create("forecast");
		const set = await patch(zeroBased, { referenceMonthlyIncome: 123456 });
		expect(set.status).toBe(200);
		expect(await set.json()).toMatchObject({ referenceMonthlyIncome: 123456 });
		setRole("editor");
		expect((await patch(zeroBased, { referenceMonthlyIncome: 0 })).status).toBe(
			200,
		);
		expect(await read(zeroBased)).toMatchObject({ referenceMonthlyIncome: 0 });
		for (const invalid of [-1, 1.5, "123", Number.MAX_SAFE_INTEGER + 1]) {
			expect(
				(
					await patch(zeroBased, {
						name: "Blocked",
						referenceMonthlyIncome: invalid,
					})
				).status,
			).toBe(400);
		}
		expect(
			(await patch(forecast, { name: "Blocked", referenceMonthlyIncome: 100 }))
				.status,
		).toBe(422);
		expect(
			(await patch(forecast, { referenceMonthlyIncome: null })).status,
		).toBe(422);
		setRole("viewer");
		expect(
			(
				await patch(zeroBased, {
					name: "Blocked",
					referenceMonthlyIncome: null,
				})
			).status,
		).toBe(403);
		expect(await read(zeroBased)).toMatchObject({
			name: "Household",
			referenceMonthlyIncome: 0,
		});
		expect(await read(forecast)).toMatchObject({
			name: "Household",
			referenceMonthlyIncome: null,
		});
		setRole("editor");
		expect(
			(await patch(zeroBased, { referenceMonthlyIncome: null })).status,
		).toBe(200);
		expect(await read(zeroBased)).toMatchObject({
			referenceMonthlyIncome: null,
		});
	});

	it("enforces owner-only timezone updates with IANA validation while preserving editor name and currency updates", async () => {
		const { createHandler, detailHandler, patchHandler, setRole } =
			await loadHandlers();

		const createRes = await createHandler({
			request: new Request("http://localhost/api/budgets", {
				method: "POST",
				body: JSON.stringify({
					name: "Household",
					currency: "USD",
					timezone: "UTC",
				}),
			}),
		} as Parameters<typeof createHandler>[0]);
		if (!(createRes instanceof Response)) throw new Error("Expected Response");
		const created = (await createRes.json()) as { id: string };

		// Owner updates timezone to valid IANA string -> 200
		setRole("owner");
		const ownerTzRes = await patchHandler({
			request: new Request(`http://localhost/api/budgets/${created.id}`, {
				method: "PATCH",
				body: JSON.stringify({ timezone: "America/Los_Angeles" }),
			}),
			params: { budgetId: created.id },
		} as Parameters<typeof patchHandler>[0]);
		if (!(ownerTzRes instanceof Response)) throw new Error("Expected Response");
		expect(ownerTzRes.status).toBe(200);
		expect(await ownerTzRes.json()).toMatchObject({
			id: created.id,
			timezone: "America/Los_Angeles",
		});

		// Owner sends invalid IANA timezones -> 400
		for (const timezone of [
			"",
			"Mars/Olympus",
			"+05:00",
			"PST",
			" America/Los_Angeles ",
		]) {
			const invalidRes = await patchHandler({
				request: new Request(`http://localhost/api/budgets/${created.id}`, {
					method: "PATCH",
					body: JSON.stringify({ timezone }),
				}),
				params: { budgetId: created.id },
			} as Parameters<typeof patchHandler>[0]);
			if (!(invalidRes instanceof Response))
				throw new Error("Expected Response");
			expect(invalidRes.status).toBe(400);
		}

		// Editor and Viewer cannot update timezone -> 403
		for (const role of ["editor", "viewer"] as const) {
			setRole(role);
			for (const payload of [
				{ timezone: "Europe/Berlin" },
				{ name: "Blocked", timezone: "Europe/Berlin" },
				{ timezone: "Mars/Olympus" },
				{ timezone: 123 },
			]) {
				const forbiddenRes = await patchHandler({
					request: new Request(`http://localhost/api/budgets/${created.id}`, {
						method: "PATCH",
						body: JSON.stringify(payload),
					}),
					params: { budgetId: created.id },
				} as Parameters<typeof patchHandler>[0]);
				if (!(forbiddenRes instanceof Response))
					throw new Error("Expected Response");
				expect(forbiddenRes.status).toBe(403);
			}
		}

		// Viewer still rejected on name/currency -> 403
		setRole("viewer");
		const viewerNameRes = await patchHandler({
			request: new Request(`http://localhost/api/budgets/${created.id}`, {
				method: "PATCH",
				body: JSON.stringify({ name: "Viewer Rename" }),
			}),
			params: { budgetId: created.id },
		} as Parameters<typeof patchHandler>[0]);
		if (!(viewerNameRes instanceof Response))
			throw new Error("Expected Response");
		expect(viewerNameRes.status).toBe(403);

		// Editor can still update name and currency -> 200
		setRole("editor");
		const editorRes = await patchHandler({
			request: new Request(`http://localhost/api/budgets/${created.id}`, {
				method: "PATCH",
				body: JSON.stringify({ name: "Editor Renamed", currency: "EUR" }),
			}),
			params: { budgetId: created.id },
		} as Parameters<typeof patchHandler>[0]);
		if (!(editorRes instanceof Response)) throw new Error("Expected Response");
		expect(editorRes.status).toBe(200);
		expect(await editorRes.json()).toMatchObject({
			id: created.id,
			name: "Editor Renamed",
			currency: "EUR",
			timezone: "America/Los_Angeles",
		});

		setRole("owner");
		const detailRes = await detailHandler({
			request: new Request(`http://localhost/api/budgets/${created.id}`),
			params: { budgetId: created.id },
		} as Parameters<typeof detailHandler>[0]);
		if (!(detailRes instanceof Response)) throw new Error("Expected Response");
		expect(await detailRes.json()).toMatchObject({
			id: created.id,
			name: "Editor Renamed",
			currency: "EUR",
			timezone: "America/Los_Angeles",
		});
	});
});

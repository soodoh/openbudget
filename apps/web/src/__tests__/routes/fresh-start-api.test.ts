import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { listBankConnections } from "@/lib/bank-sync/bank-connection-service";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { ForecastRolloverService } from "@/lib/services/forecast-rollover-settings";
import { createTestDb } from "../test-utils";

describe("/api/budgets/$budgetId/fresh-start route", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let ownerId: string;
	let editorId: string;
	let viewerId: string;
	let activeUserId: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		ownerId = generateId();
		editorId = generateId();
		viewerId = generateId();
		activeUserId = ownerId;

		const now = new Date();
		db.insert(schema.user)
			.values([
				{
					id: ownerId,
					name: "Owner",
					email: "owner@example.com",
					emailVerified: false,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: editorId,
					name: "Editor",
					email: "editor@example.com",
					emailVerified: false,
					createdAt: now,
					updatedAt: now,
				},
				{
					id: viewerId,
					name: "Viewer",
					email: "viewer@example.com",
					emailVerified: false,
					createdAt: now,
					updatedAt: now,
				},
			])
			.run();
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
	});

	async function loadFreshStartHandler() {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({
			auth: {
				api: {
					getSession: vi.fn(async () => ({ user: { id: activeUserId } })),
				},
			},
		}));

		const route = await import("@/routes/api/budgets/$budgetId/fresh-start");
		const handlers = route.Route.options.server?.handlers;
		if (!handlers || typeof handlers === "function") {
			throw new Error("Missing route handlers");
		}
		const post = handlers.POST;
		if (typeof post !== "function") {
			throw new Error("Missing POST handler");
		}
		return post;
	}

	async function callFreshStart(
		post: Awaited<ReturnType<typeof loadFreshStartHandler>>,
		budgetId: string,
		body: unknown,
	): Promise<Response> {
		try {
			const res = await post({
				request: new Request(
					`http://localhost/api/budgets/${budgetId}/fresh-start`,
					{
						method: "POST",
						body: JSON.stringify(body),
					},
				),
				params: { budgetId },
			} as Parameters<typeof post>[0]);
			if (!(res instanceof Response)) throw new Error("Expected Response");
			return res;
		} catch (thrown) {
			if (thrown instanceof Response) return thrown;
			throw thrown;
		}
	}

	it("rejects Editor and Viewer roles with 403", async () => {
		const budgetService = new BudgetService(db);
		const source = budgetService.create(ownerId, {
			name: "Team Budget",
			mode: "zero_based",
		});
		db.insert(schema.budgetMember)
			.values([
				{
					id: generateId(),
					budgetId: source.id,
					userId: editorId,
					role: "editor",
				},
				{
					id: generateId(),
					budgetId: source.id,
					userId: viewerId,
					role: "viewer",
				},
			])
			.run();

		const post = await loadFreshStartHandler();

		activeUserId = editorId;
		const editorRes = await callFreshStart(post, source.id, {
			name: "Editor Attempt",
			month: "2026-04",
			mode: "forecast",
		});
		expect(editorRes.status).toBe(403);

		activeUserId = viewerId;
		const viewerRes = await callFreshStart(post, source.id, {
			name: "Viewer Attempt",
			month: "2026-04",
			mode: "forecast",
		});
		expect(viewerRes.status).toBe(403);
	});

	it("defaults target mode to source mode when omitted, converts cross-mode when mode is provided, and rejects invalid mode or month with 400", async () => {
		const budgetService = new BudgetService(db);
		const zbSource = budgetService.create(ownerId, {
			name: "ZB Source",
			currency: "USD",
			mode: "zero_based",
			timezone: "America/New_York",
			template: "standard",
		});
		const forecastSource = budgetService.create(ownerId, {
			name: "Forecast Source",
			currency: "EUR",
			mode: "forecast",
			timezone: "Europe/Paris",
			template: "standard",
		});
		db.insert(schema.financialAccount)
			.values({
				id: "api-fc-card",
				budgetId: forecastSource.id,
				name: "Visa Infinite",
				type: "credit_card",
				onBudget: true,
			})
			.run();

		const post = await loadFreshStartHandler();
		activeUserId = ownerId;

		// Invalid mode -> 400
		const badModeRes = await callFreshStart(post, zbSource.id, {
			name: "Invalid Mode",
			month: "2026-04",
			mode: "envelope",
		});
		expect(badModeRes.status).toBe(400);

		// Invalid month -> 400
		const badMonthRes = await callFreshStart(post, zbSource.id, {
			name: "Invalid Month",
			month: "2026-99",
			mode: "forecast",
		});
		expect(badMonthRes.status).toBe(400);

		// Omitted mode preserves source mode ("forecast")
		const sameModeRes = await callFreshStart(post, forecastSource.id, {
			name: "Same Forecast",
			month: "2026-04",
		});
		expect(sameModeRes.status).toBe(201);
		expect(await sameModeRes.json()).toMatchObject({
			name: "Same Forecast",
			currency: "EUR",
			mode: "forecast",
			timezone: "Europe/Paris",
		});

		// Cross-mode ZB -> Forecast
		const z2fRes = await callFreshStart(post, zbSource.id, {
			name: "Converted Forecast",
			month: "2026-04",
			mode: "forecast",
		});
		expect(z2fRes.status).toBe(201);
		const z2f = await z2fRes.json();
		expect(z2f).toMatchObject({
			name: "Converted Forecast",
			currency: "USD",
			mode: "forecast",
			timezone: "America/New_York",
		});
		expect(
			new CategoryService(db)
				.listGroupsWithCategories(z2f.id)
				.some((g) => g.kind === "income"),
		).toBe(true);

		// Cross-mode Forecast -> ZB
		const f2zRes = await callFreshStart(post, forecastSource.id, {
			name: "Converted ZB",
			month: "2026-04",
			mode: "zero_based",
		});
		expect(f2zRes.status).toBe(201);
		const f2z = await f2zRes.json();
		expect(f2z).toMatchObject({
			name: "Converted ZB",
			currency: "EUR",
			mode: "zero_based",
			timezone: "Europe/Paris",
		});
		expect(
			new CategoryService(db)
				.listGroupsWithCategories(f2z.id)
				.some((g) => g.kind === "cc_payment"),
		).toBe(true);
	});

	async function loadSuggestionsHandler() {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({
			auth: {
				api: {
					getSession: vi.fn(async () => ({ user: { id: activeUserId } })),
				},
			},
		}));
		const route = await import(
			"@/routes/api/budgets/$budgetId/fresh-start.flex-bucket-suggestions"
		);
		const handlers = route.Route.options.server?.handlers;
		if (!handlers || typeof handlers === "function") {
			throw new Error("Missing route handlers");
		}
		const get = handlers.GET;
		if (typeof get !== "function") throw new Error("Missing GET handler");
		return async (budgetId: string): Promise<Response> => {
			try {
				const res = await get({
					request: new Request(
						`http://localhost/api/budgets/${budgetId}/fresh-start/flex-bucket-suggestions`,
					),
					params: { budgetId },
				} as Parameters<typeof get>[0]);
				if (!(res instanceof Response)) throw new Error("Expected Response");
				return res;
			} catch (thrown) {
				if (thrown instanceof Response) return thrown;
				throw thrown;
			}
		};
	}

	function seedZeroBasedSource(): string {
		const source = new BudgetService(db).create(ownerId, {
			name: "ZB Source",
			mode: "zero_based",
		});
		db.insert(schema.categoryGroup)
			.values({
				id: "api-everyday",
				budgetId: source.id,
				name: "Everyday",
				kind: "expense",
			})
			.run();
		db.insert(schema.category)
			.values({ id: "api-dining", groupId: "api-everyday", name: "Dining" })
			.run();
		db.insert(schema.budgetMember)
			.values({
				id: generateId(),
				budgetId: source.id,
				userId: editorId,
				role: "editor",
			})
			.run();
		return source.id;
	}

	it("lists Flex Bucket suggestions for Owners of a Zero-Based budget only", async () => {
		const sourceId = seedZeroBasedSource();
		const forecast = new BudgetService(db).create(ownerId, {
			name: "Forecast Source",
			mode: "forecast",
		});
		const getSuggestions = await loadSuggestionsHandler();

		const ok = await getSuggestions(sourceId);
		expect(ok.status).toBe(200);
		expect(await ok.json()).toEqual([
			{
				categoryId: "api-dining",
				name: "Dining",
				groupName: "Everyday",
				suggestedBucket: "flex",
			},
		]);
		expect((await getSuggestions(forecast.id)).status).toBe(422);

		activeUserId = editorId;
		expect((await getSuggestions(sourceId)).status).toBe(403);
	});

	it("creates the Forecast budget with the submitted Flex Buckets and rejects unknown buckets with 400", async () => {
		const sourceId = seedZeroBasedSource();
		const post = await loadFreshStartHandler();

		const bad = await callFreshStart(post, sourceId, {
			name: "Converted",
			month: "2026-04",
			mode: "forecast",
			flexBuckets: { "api-dining": "sometimes" },
		});
		expect(bad.status).toBe(400);

		const res = await callFreshStart(post, sourceId, {
			name: "Converted",
			month: "2026-04",
			mode: "forecast",
			flexBuckets: { "api-dining": "non_monthly" },
		});
		expect(res.status).toBe(201);
		const created = (await res.json()) as { id: string };
		expect(
			new ForecastPlanningService(db)
				.getMonth(created.id, "2026-04")
				.rows.filter((row) => row.groupKind === "expense")
				.map(({ name, flexBucket }) => [name, flexBucket]),
		).toEqual([
			["Dining", "non_monthly"],
			["Flex Budget", "flex"],
		]);
	});

	async function loadRolloverBalancesHandler() {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({
			auth: {
				api: {
					getSession: vi.fn(async () => ({ user: { id: activeUserId } })),
				},
			},
		}));
		const route = await import(
			"@/routes/api/budgets/$budgetId/fresh-start.rollover-balances"
		);
		const handlers = route.Route.options.server?.handlers;
		if (!handlers || typeof handlers === "function") {
			throw new Error("Missing route handlers");
		}
		const get = handlers.GET;
		if (typeof get !== "function") throw new Error("Missing GET handler");
		return async (budgetId: string, month: string): Promise<Response> => {
			try {
				const res = await get({
					request: new Request(
						`http://localhost/api/budgets/${budgetId}/fresh-start/rollover-balances?month=${month}`,
					),
					params: { budgetId },
				} as Parameters<typeof get>[0]);
				if (!(res instanceof Response)) throw new Error("Expected Response");
				return res;
			} catch (thrown) {
				if (thrown instanceof Response) return thrown;
				throw thrown;
			}
		};
	}

	/** A Forecast budget whose Fixed Dining Category has Rollover on. */
	function seedForecastSource(): string {
		const source = new BudgetService(db).create(ownerId, {
			name: "Forecast Source",
			mode: "forecast",
		});
		db.insert(schema.categoryGroup)
			.values({
				id: "api-living",
				budgetId: source.id,
				name: "Living",
				kind: "expense",
			})
			.run();
		db.insert(schema.category)
			.values({
				id: "api-forecast-dining",
				groupId: "api-living",
				name: "Dining",
				flexBucket: "fixed",
			})
			.run();
		new ForecastPlanningService(db).setPlanned(
			source.id,
			{
				target: { kind: "category", categoryId: "api-forecast-dining" },
				month: "2026-11",
				amount: 30000,
			},
			"owner",
		);
		new ForecastRolloverService(db).setRollover(
			source.id,
			{
				target: { kind: "category", categoryId: "api-forecast-dining" },
				enabled: true,
				startMonth: "2026-11",
			},
			"owner",
		);
		db.insert(schema.budgetMember)
			.values({
				id: generateId(),
				budgetId: source.id,
				userId: editorId,
				role: "editor",
			})
			.run();
		return source.id;
	}

	it("lists current Rollover balances for Owners of a Forecast budget only, and rejects an invalid month with 400", async () => {
		const sourceId = seedForecastSource();
		const zeroBased = seedZeroBasedSource();
		const getBalances = await loadRolloverBalancesHandler();

		const ok = await getBalances(sourceId, "2026-12");
		expect(ok.status).toBe(200);
		expect(await ok.json()).toEqual([
			{
				target: { kind: "category", categoryId: "api-forecast-dining" },
				name: "Dining",
				groupName: "Living",
				currentBalance: 30000,
			},
		]);
		expect((await getBalances(sourceId, "December")).status).toBe(400);
		expect((await getBalances(zeroBased, "2026-12")).status).toBe(422);

		activeUserId = editorId;
		expect((await getBalances(sourceId, "2026-12")).status).toBe(403);
	});

	async function loadInvestmentAccountsHandler() {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({
			auth: {
				api: {
					getSession: vi.fn(async () => ({ user: { id: activeUserId } })),
				},
			},
		}));
		const route = await import(
			"@/routes/api/budgets/$budgetId/fresh-start.investment-accounts"
		);
		const handlers = route.Route.options.server?.handlers;
		if (!handlers || typeof handlers === "function") {
			throw new Error("Missing route handlers");
		}
		const get = handlers.GET;
		if (typeof get !== "function") throw new Error("Missing GET handler");
		return async (budgetId: string): Promise<Response> => {
			try {
				const res = await get({
					request: new Request(
						`http://localhost/api/budgets/${budgetId}/fresh-start/investment-accounts`,
					),
					params: { budgetId },
				} as Parameters<typeof get>[0]);
				if (!(res instanceof Response)) throw new Error("Expected Response");
				return res;
			} catch (thrown) {
				if (thrown instanceof Response) return thrown;
				throw thrown;
			}
		};
	}

	it("lists the open Investment Accounts a Fresh Start carries over, for Owners only", async () => {
		const sourceId = seedZeroBasedSource();
		const investment = {
			budgetId: sourceId,
			type: "inv_brokerage",
			onBudget: false,
		} as const;
		db.insert(schema.financialAccount)
			.values([
				{
					...investment,
					id: "api-brokerage",
					name: "Brokerage",
					cashSettlementBalance: 25_000,
				},
				{ ...investment, id: "api-old", name: "Old", closed: true },
			])
			.run();
		const getAccounts = await loadInvestmentAccountsHandler();

		const ok = await getAccounts(sourceId);
		expect(ok.status).toBe(200);
		expect(await ok.json()).toEqual([
			{
				accountId: "api-brokerage",
				name: "Brokerage",
				valuationMode: "holdings",
				holdingsCount: 0,
				cashSettlementBalance: 25_000,
				openingBalance: 0,
			},
		]);

		for (const memberId of [editorId, viewerId]) {
			activeUserId = memberId;
			expect((await getAccounts(sourceId)).status).toBe(403);
		}
	});

	it("starts the Forecast budget's Rollover from the submitted balances and rejects non-integer balances with 400", async () => {
		const sourceId = seedForecastSource();
		const post = await loadFreshStartHandler();

		const bad = await callFreshStart(post, sourceId, {
			name: "Next Year",
			month: "2026-12",
			rolloverStartingBalances: { "category:api-forecast-dining": 12.5 },
		});
		expect(bad.status).toBe(400);

		const res = await callFreshStart(post, sourceId, {
			name: "Next Year",
			month: "2026-12",
			rolloverStartingBalances: { "category:api-forecast-dining": -2500 },
		});
		expect(res.status).toBe(201);
		const created = (await res.json()) as { id: string };
		expect(
			new ForecastPlanningService(db)
				.getMonth(created.id, "2026-12")
				.rows.filter((row) => row.groupKind === "expense")
				.map(({ name, rolloverCarry }) => [name, rolloverCarry]),
		).toEqual([
			["Dining", -2500],
			["Flex Budget", 0],
		]);
	});

	it("moves Bank Connections to the new budget only when an Owner opts in", async () => {
		const source = new BudgetService(db).create(ownerId, {
			name: "Synced Budget",
		});
		db.insert(schema.budgetMember)
			.values({
				id: generateId(),
				budgetId: source.id,
				userId: editorId,
				role: "editor",
			})
			.run();
		db.insert(schema.bankConnection)
			.values({
				id: "api-connection",
				budgetId: source.id,
				provider: "simplefin",
				displayName: "SimpleFIN",
				encryptedCredentials: "sealed",
			})
			.run();
		const connectionsOf = (budgetId: string) =>
			listBankConnections(db, budgetId).map(({ id }) => id);
		const post = await loadFreshStartHandler();

		activeUserId = editorId;
		const editorRes = await callFreshStart(post, source.id, {
			name: "Editor Attempt",
			month: "2026-04",
			moveBankConnections: true,
		});
		expect(editorRes.status).toBe(403);
		expect(connectionsOf(source.id)).toEqual(["api-connection"]);

		activeUserId = ownerId;
		const badRes = await callFreshStart(post, source.id, {
			name: "Bad Flag",
			month: "2026-04",
			moveBankConnections: "yes",
		});
		expect(badRes.status).toBe(400);

		const keptRes = await callFreshStart(post, source.id, {
			name: "Kept",
			month: "2026-04",
		});
		expect(keptRes.status).toBe(201);
		expect(connectionsOf(source.id)).toEqual(["api-connection"]);

		const movedRes = await callFreshStart(post, source.id, {
			name: "Moved",
			month: "2026-04",
			moveBankConnections: true,
		});
		expect(movedRes.status).toBe(201);
		const moved = (await movedRes.json()) as { id: string };
		expect(connectionsOf(moved.id)).toEqual(["api-connection"]);
		expect(connectionsOf(source.id)).toEqual([]);
	});
});

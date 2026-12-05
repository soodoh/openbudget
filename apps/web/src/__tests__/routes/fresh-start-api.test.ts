import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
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
});

import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import {
	type DashboardPreferences,
	DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE,
} from "@/lib/contracts/dashboard";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import { MemberService } from "@/lib/services/member-service";
import { createTestDb } from "../test-utils";

type RouteHandler = (context: {
	request: Request;
	params: { budgetId: string };
}) => Promise<Response> | Response;

describe("/api/budgets/$budgetId/dashboard/preferences routes", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let ownerId: string;
	let editorId: string;
	let viewerId: string;
	let outsiderId: string;
	let zeroBasedBudgetId: string;
	let forecastBudgetId: string;
	let activeUserId: string | null;

	function createUser(email: string): string {
		const id = generateId();
		db.insert(schema.user)
			.values({
				id,
				name: email.split("@")[0],
				email,
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		return id;
	}

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		ownerId = createUser("owner@example.com");
		editorId = createUser("editor@example.com");
		viewerId = createUser("viewer@example.com");
		outsiderId = createUser("outsider@example.com");
		activeUserId = ownerId;

		const budgets = new BudgetService(db);
		const members = new MemberService(db);
		zeroBasedBudgetId = budgets.create(ownerId, {
			name: "Zero-Based",
			mode: "zero_based",
		}).id;
		forecastBudgetId = budgets.create(ownerId, {
			name: "Forecast",
			mode: "forecast",
		}).id;

		for (const budgetId of [zeroBasedBudgetId, forecastBudgetId]) {
			members.addByEmail(budgetId, {
				email: "editor@example.com",
				role: "editor",
			});
			members.addByEmail(budgetId, {
				email: "viewer@example.com",
				role: "viewer",
			});
		}
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth");
	});

	async function loadHandlers() {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth", () => ({
			auth: {
				api: {
					getSession: vi.fn(async () =>
						activeUserId
							? {
									user: { id: activeUserId, name: "Member" },
									session: { id: `session-${activeUserId}` },
								}
							: null,
					),
				},
			},
		}));

		const [prefsRoute, resetRoute] = await Promise.all([
			import("@/routes/api/budgets/$budgetId/dashboard/preferences"),
			import("@/routes/api/budgets/$budgetId/dashboard/preferences.reset"),
		]);
		const prefsHandlers = prefsRoute.Route.options.server?.handlers as Record<
			string,
			RouteHandler
		>;
		const resetHandlers = resetRoute.Route.options.server?.handlers as Record<
			string,
			RouteHandler
		>;
		return {
			getPrefs: prefsHandlers.GET,
			putPrefs: prefsHandlers.PUT,
			resetPrefs: resetHandlers.POST,
		};
	}

	it("rejects unauthenticated requests with 401 and non-members with 403", async () => {
		const { getPrefs, putPrefs, resetPrefs } = await loadHandlers();

		activeUserId = null;
		const unauthGet = await getPrefs({
			request: new Request(
				"http://localhost/api/budgets/b/dashboard/preferences",
			),
			params: { budgetId: zeroBasedBudgetId },
		});
		expect(unauthGet.status).toBe(401);

		activeUserId = outsiderId;
		const outsiderGet = await getPrefs({
			request: new Request(
				"http://localhost/api/budgets/b/dashboard/preferences",
			),
			params: { budgetId: zeroBasedBudgetId },
		});
		expect(outsiderGet.status).toBe(403);

		const outsiderPut = await putPrefs({
			request: new Request(
				"http://localhost/api/budgets/b/dashboard/preferences",
				{
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ defaultLandingTab: "reports" }),
				},
			),
			params: { budgetId: zeroBasedBudgetId },
		});
		expect(outsiderPut.status).toBe(403);

		const outsiderReset = await resetPrefs({
			request: new Request(
				"http://localhost/api/budgets/b/dashboard/preferences/reset",
				{ method: "POST" },
			),
			params: { budgetId: zeroBasedBudgetId },
		});
		expect(outsiderReset.status).toBe(403);

		// Missing budgets are rejected with 403 by requireBudgetAccess across all endpoints.
		activeUserId = ownerId;
		const missingGet = await getPrefs({
			request: new Request(
				"http://localhost/api/budgets/missing/dashboard/preferences",
			),
			params: { budgetId: "missing" },
		});
		expect(missingGet.status).toBe(403);

		const missingPut = await putPrefs({
			request: new Request(
				"http://localhost/api/budgets/missing/dashboard/preferences",
				{
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ defaultLandingTab: "reports" }),
				},
			),
			params: { budgetId: "missing" },
		});
		expect(missingPut.status).toBe(403);

		const missingReset = await resetPrefs({
			request: new Request(
				"http://localhost/api/budgets/missing/dashboard/preferences/reset",
				{ method: "POST" },
			),
			params: { budgetId: "missing" },
		});
		expect(missingReset.status).toBe(403);
	});

	it("allows Owner, Editor, and Viewer to read, update, and reset their own preferences without affecting other members", async () => {
		const { getPrefs, putPrefs, resetPrefs } = await loadHandlers();

		for (const memberId of [ownerId, editorId, viewerId]) {
			activeUserId = memberId;
			const getRes = await getPrefs({
				request: new Request(
					`http://localhost/api/budgets/${zeroBasedBudgetId}/dashboard/preferences`,
				),
				params: { budgetId: zeroBasedBudgetId },
			});
			expect(getRes.status).toBe(200);
			expect(getRes.headers.get("cache-control")).toBe("no-store");
			const defaults = (await getRes.json()) as DashboardPreferences;
			expect(defaults).toEqual({
				defaultLandingTab: "auto",
				resolvedLandingTab: "budget",
				widgetOrder: [...DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE.zero_based],
				hiddenWidgetIds: [],
			});
		}

		// Viewer updates landing tab and widget visibility on Zero-Based Budget.
		activeUserId = viewerId;
		const viewerPut = await putPrefs({
			request: new Request(
				`http://localhost/api/budgets/${zeroBasedBudgetId}/dashboard/preferences`,
				{
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						defaultLandingTab: "dashboard",
						hiddenWidgetIds: ["accounts_summary"],
					}),
				},
			),
			params: { budgetId: zeroBasedBudgetId },
		});
		expect(viewerPut.status).toBe(200);
		expect(await viewerPut.json()).toMatchObject({
			defaultLandingTab: "dashboard",
			resolvedLandingTab: "dashboard",
			hiddenWidgetIds: ["accounts_summary"],
		});

		// Owner still sees defaults on Zero-Based Budget.
		activeUserId = ownerId;
		const ownerGet = await getPrefs({
			request: new Request(
				`http://localhost/api/budgets/${zeroBasedBudgetId}/dashboard/preferences`,
			),
			params: { budgetId: zeroBasedBudgetId },
		});
		expect(await ownerGet.json()).toMatchObject({
			defaultLandingTab: "auto",
			resolvedLandingTab: "budget",
			hiddenWidgetIds: [],
		});

		// Owner updates their own preferences on Zero-Based Budget without affecting Viewer.
		activeUserId = ownerId;
		const ownerPut = await putPrefs({
			request: new Request(
				`http://localhost/api/budgets/${zeroBasedBudgetId}/dashboard/preferences`,
				{
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						defaultLandingTab: "recurring",
						hiddenWidgetIds: ["cash_flow"],
					}),
				},
			),
			params: { budgetId: zeroBasedBudgetId },
		});
		expect(ownerPut.status).toBe(200);
		expect(await ownerPut.json()).toMatchObject({
			defaultLandingTab: "recurring",
			resolvedLandingTab: "recurring",
			hiddenWidgetIds: ["cash_flow"],
		});

		// Viewer still sees their own Zero-Based preferences after Owner's update.
		activeUserId = viewerId;
		const viewerStillSaved = await getPrefs({
			request: new Request(
				`http://localhost/api/budgets/${zeroBasedBudgetId}/dashboard/preferences`,
			),
			params: { budgetId: zeroBasedBudgetId },
		});
		expect(await viewerStillSaved.json()).toMatchObject({
			defaultLandingTab: "dashboard",
			resolvedLandingTab: "dashboard",
			hiddenWidgetIds: ["accounts_summary"],
		});

		// Editor updates Forecast Budget preferences.
		activeUserId = editorId;
		const editorPut = await putPrefs({
			request: new Request(
				`http://localhost/api/budgets/${forecastBudgetId}/dashboard/preferences`,
				{
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						defaultLandingTab: "reports",
						widgetOrder: [
							"goals_progress",
							"budget_snapshot",
							"net_worth",
							"cash_flow",
							"upcoming_recurring",
							"recent_transactions",
							"accounts_summary",
							"investments_summary",
						],
					}),
				},
			),
			params: { budgetId: forecastBudgetId },
		});
		expect(editorPut.status).toBe(200);
		expect(await editorPut.json()).toMatchObject({
			defaultLandingTab: "reports",
			resolvedLandingTab: "reports",
			widgetOrder: [
				"goals_progress",
				"budget_snapshot",
				"net_worth",
				"cash_flow",
				"upcoming_recurring",
				"recent_transactions",
				"accounts_summary",
				"investments_summary",
			],
		});

		// Viewer resets their preferences back to mode defaults; Owner's and Editor's stay intact.
		activeUserId = viewerId;
		const viewerReset = await resetPrefs({
			request: new Request(
				`http://localhost/api/budgets/${zeroBasedBudgetId}/dashboard/preferences/reset`,
				{ method: "POST" },
			),
			params: { budgetId: zeroBasedBudgetId },
		});
		expect(viewerReset.status).toBe(200);
		expect(await viewerReset.json()).toEqual({
			defaultLandingTab: "auto",
			resolvedLandingTab: "budget",
			widgetOrder: [...DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE.zero_based],
			hiddenWidgetIds: [],
		});

		activeUserId = ownerId;
		const ownerStillSaved = await getPrefs({
			request: new Request(
				`http://localhost/api/budgets/${zeroBasedBudgetId}/dashboard/preferences`,
			),
			params: { budgetId: zeroBasedBudgetId },
		});
		expect(await ownerStillSaved.json()).toMatchObject({
			defaultLandingTab: "recurring",
			resolvedLandingTab: "recurring",
			hiddenWidgetIds: ["cash_flow"],
		});

		// Owner resets their Zero-Based preferences; Editor's Forecast preferences stay intact.
		const ownerReset = await resetPrefs({
			request: new Request(
				`http://localhost/api/budgets/${zeroBasedBudgetId}/dashboard/preferences/reset`,
				{ method: "POST" },
			),
			params: { budgetId: zeroBasedBudgetId },
		});
		expect(ownerReset.status).toBe(200);
		expect(await ownerReset.json()).toEqual({
			defaultLandingTab: "auto",
			resolvedLandingTab: "budget",
			widgetOrder: [...DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE.zero_based],
			hiddenWidgetIds: [],
		});

		activeUserId = editorId;
		const editorGet = await getPrefs({
			request: new Request(
				`http://localhost/api/budgets/${forecastBudgetId}/dashboard/preferences`,
			),
			params: { budgetId: forecastBudgetId },
		});
		expect(await editorGet.json()).toMatchObject({
			defaultLandingTab: "reports",
			resolvedLandingTab: "reports",
		});

		// Editor resets their Forecast preferences back to Forecast mode defaults.
		const editorReset = await resetPrefs({
			request: new Request(
				`http://localhost/api/budgets/${forecastBudgetId}/dashboard/preferences/reset`,
				{ method: "POST" },
			),
			params: { budgetId: forecastBudgetId },
		});
		expect(editorReset.status).toBe(200);
		expect(await editorReset.json()).toEqual({
			defaultLandingTab: "auto",
			resolvedLandingTab: "dashboard",
			widgetOrder: [...DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE.forecast],
			hiddenWidgetIds: [],
		});
	});

	it("returns 400 for invalid payloads and 422 for mode-ineligible widgets", async () => {
		const { putPrefs } = await loadHandlers();
		activeUserId = ownerId;

		const badJson = await putPrefs({
			request: new Request(
				`http://localhost/api/budgets/${zeroBasedBudgetId}/dashboard/preferences`,
				{
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: "{not-json",
				},
			),
			params: { budgetId: zeroBasedBudgetId },
		});
		expect(badJson.status).toBe(400);

		const badTab = await putPrefs({
			request: new Request(
				`http://localhost/api/budgets/${zeroBasedBudgetId}/dashboard/preferences`,
				{
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ defaultLandingTab: "overview" }),
				},
			),
			params: { budgetId: zeroBasedBudgetId },
		});
		expect(badTab.status).toBe(400);

		const ineligibleWidget = await putPrefs({
			request: new Request(
				`http://localhost/api/budgets/${zeroBasedBudgetId}/dashboard/preferences`,
				{
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ hiddenWidgetIds: ["goals_progress"] }),
				},
			),
			params: { budgetId: zeroBasedBudgetId },
		});
		expect(ineligibleWidget.status).toBe(422);
	});
});

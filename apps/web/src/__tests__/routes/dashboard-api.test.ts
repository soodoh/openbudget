import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { DashboardWidgetId } from "@/lib/contracts/common";
import {
	type DashboardPreferences,
	type DashboardResponse,
	mergeVisibleDashboardWidgetOrder,
} from "@/lib/contracts/dashboard";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { GoalService } from "@/lib/services/goal-service";
import { MemberService } from "@/lib/services/member-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

type RouteHandler = (context: {
	request: Request;
	params: { budgetId: string };
}) => Promise<Response> | Response;

describe("/api/budgets/$budgetId/dashboard route", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let ownerId: string;
	let viewerId: string;
	let outsiderId: string;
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
		viewerId = createUser("viewer@example.com");
		outsiderId = createUser("outsider@example.com");
		activeUserId = ownerId;

		const budgets = new BudgetService(db);
		const members = new MemberService(db);
		forecastBudgetId = budgets.create(ownerId, {
			name: "Shared Forecast",
			currency: "USD",
			mode: "forecast",
			timezone: "UTC",
		}).id;

		members.addByEmail(forecastBudgetId, {
			email: "viewer@example.com",
			role: "viewer",
		});
	});

	afterEach(() => {
		vi.useRealTimers();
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

		const [dashboardRoute, prefsRoute] = await Promise.all([
			import("@/routes/api/budgets/$budgetId/dashboard/index"),
			import("@/routes/api/budgets/$budgetId/dashboard/preferences"),
		]);
		const dashboardHandlers = dashboardRoute.Route.options.server
			?.handlers as Record<string, RouteHandler>;
		const prefsHandlers = prefsRoute.Route.options.server?.handlers as Record<
			string,
			RouteHandler
		>;
		return {
			getDashboard: dashboardHandlers.GET,
			getPrefs: prefsHandlers.GET,
			putPrefs: prefsHandlers.PUT,
		};
	}

	it("rejects unauthenticated requests with 401 and non-members or missing budgets with 403", async () => {
		const { getDashboard } = await loadHandlers();

		activeUserId = null;
		const unauth = await getDashboard({
			request: new Request(
				`http://localhost/api/budgets/${forecastBudgetId}/dashboard`,
			),
			params: { budgetId: forecastBudgetId },
		});
		expect(unauth.status).toBe(401);

		activeUserId = outsiderId;
		const forbidden = await getDashboard({
			request: new Request(
				`http://localhost/api/budgets/${forecastBudgetId}/dashboard`,
			),
			params: { budgetId: forecastBudgetId },
		});
		expect(forbidden.status).toBe(403);

		activeUserId = ownerId;
		const missing = await getDashboard({
			request: new Request("http://localhost/api/budgets/missing/dashboard"),
			params: { budgetId: "missing" },
		});
		expect(missing.status).toBe(403);
	});

	it("satisfies the T1 + T2 worked acceptance example across Owner and Viewer", async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-03-15T12:00:00Z"));

		const accounts = new AccountService(db);
		const categories = new CategoryService(db);
		const forecast = new ForecastPlanningService(db);
		const transactions = new TransactionService(db);

		// Checking balance ends at $2,500.00 after a $400.00 Flex expense
		const checking = accounts.create(
			forecastBudgetId,
			{
				name: "Checking",
				type: "checking",
				openingBalance: 290_000,
				openingDate: "2026-03-01",
			},
			"owner",
		);
		const expenseGroup = categories.createGroup(forecastBudgetId, {
			name: "Everyday",
			kind: "expense",
		});
		const dining = categories.createCategory(
			forecastBudgetId,
			expenseGroup.id,
			{ name: "Dining" },
		);
		forecast.setPlanned(
			forecastBudgetId,
			{ target: { kind: "flex_budget" }, month: "2026-03", amount: 100_000 },
			"owner",
		);
		transactions.create(
			forecastBudgetId,
			{
				accountId: checking.id,
				categoryId: dining.id,
				date: "2026-03-10",
				amount: -40_000,
			},
			"owner",
		);

		const { getDashboard, getPrefs, putPrefs } = await loadHandlers();

		// Viewer sets defaultLandingTab: "budget", drags Accounts Summary above Budget Snapshot, and hides Budget Snapshot
		activeUserId = viewerId;
		const initialViewerPrefs = (await (
			await getPrefs({
				request: new Request(
					`http://localhost/api/budgets/${forecastBudgetId}/dashboard/preferences`,
				),
				params: { budgetId: forecastBudgetId },
			})
		).json()) as DashboardPreferences;

		const reorderedForViewer = mergeVisibleDashboardWidgetOrder(
			initialViewerPrefs.widgetOrder,
			["accounts_summary", "budget_snapshot"],
		);
		const putRes = await putPrefs({
			request: new Request(
				`http://localhost/api/budgets/${forecastBudgetId}/dashboard/preferences`,
				{
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						defaultLandingTab: "budget",
						widgetOrder: reorderedForViewer,
						hiddenWidgetIds: ["budget_snapshot"],
					}),
				},
			),
			params: { budgetId: forecastBudgetId },
		});
		expect(putRes.status).toBe(200);

		// Owner opens /budgets/$budgetId -> resolves to dashboard; GET /dashboard returns Budget Snapshot above Accounts Summary
		activeUserId = ownerId;
		const ownerPrefs = (await (
			await getPrefs({
				request: new Request(
					`http://localhost/api/budgets/${forecastBudgetId}/dashboard/preferences`,
				),
				params: { budgetId: forecastBudgetId },
			})
		).json()) as DashboardPreferences;
		expect(ownerPrefs.resolvedLandingTab).toBe("dashboard");

		const ownerDashRes = await getDashboard({
			request: new Request(
				`http://localhost/api/budgets/${forecastBudgetId}/dashboard`,
			),
			params: { budgetId: forecastBudgetId },
		});
		expect(ownerDashRes.status).toBe(200);
		expect(ownerDashRes.headers.get("Cache-Control")).toBe("no-store");
		const ownerDash = (await ownerDashRes.json()) as DashboardResponse;
		expect(ownerDash.widgets.map((w) => [w.id, w.visible])).toEqual([
			["budget_snapshot", true],
			["net_worth", true],
			["cash_flow", true],
			["upcoming_recurring", true],
			["recent_transactions", true],
			["accounts_summary", true],
		]);
		expect(ownerDash.payloads.budget_snapshot).toMatchObject({
			mode: "forecast",
			layout: "flex",
			flex: {
				planned: 100_000,
				actual: 40_000,
				remaining: 60_000,
				pacing: {
					today: "2026-03-15",
					dayOfMonth: 15,
					daysInMonth: 31,
				},
			},
		});
		expect(
			ownerDash.payloads.accounts_summary?.families.find(
				(f) => f.family === "cash",
			)?.balance,
		).toBe(250_000);

		// Viewer opens /budgets/$budgetId -> resolves to budget; navigating to Dashboard omits budget_snapshot payload and puts accounts_summary first
		activeUserId = viewerId;
		const viewerPrefs = (await (
			await getPrefs({
				request: new Request(
					`http://localhost/api/budgets/${forecastBudgetId}/dashboard/preferences`,
				),
				params: { budgetId: forecastBudgetId },
			})
		).json()) as DashboardPreferences;
		expect(viewerPrefs.resolvedLandingTab).toBe("budget");

		const viewerDashRes = await getDashboard({
			request: new Request(
				`http://localhost/api/budgets/${forecastBudgetId}/dashboard`,
			),
			params: { budgetId: forecastBudgetId },
		});
		expect(viewerDashRes.status).toBe(200);
		const viewerDash = (await viewerDashRes.json()) as DashboardResponse;
		expect("budget_snapshot" in viewerDash.payloads).toBe(false);
		expect(viewerDash.widgets.map((w) => [w.id, w.visible])).toEqual([
			["accounts_summary", true],
			["net_worth", true],
			["cash_flow", true],
			["upcoming_recurring", true],
			["recent_transactions", true],
			["budget_snapshot", false],
		]);
		expect(
			viewerDash.payloads.accounts_summary?.families.find(
				(f) => f.family === "cash",
			)?.balance,
		).toBe(250_000);
		// Non-rendered widgets were preserved in Viewer's stored widgetOrder
		expect(viewerDash.preferences.widgetOrder).toEqual(reorderedForViewer);
	});

	it("auto-shows Goals Progress and Investments Summary once eligible, keeping the member's order", async () => {
		const { getDashboard, putPrefs } = await loadHandlers();
		const params = { budgetId: forecastBudgetId };
		const url = `http://localhost/api/budgets/${forecastBudgetId}/dashboard`;
		const read = async () =>
			(await (
				await getDashboard({ request: new Request(url), params })
			).json()) as DashboardResponse;
		const visibleIds = (dashboard: DashboardResponse) =>
			dashboard.widgets.map(({ id }) => id);

		const empty = await read();
		expect(visibleIds(empty)).not.toContain("goals_progress");
		expect(visibleIds(empty)).not.toContain("investments_summary");

		new GoalService(db).create(
			forecastBudgetId,
			{ name: "Emergency Fund", targetAmount: 1_000_000 },
			"owner",
		);
		const withGoal = await read();
		expect(
			withGoal.payloads.goals_progress?.goals.map(({ name }) => name),
		).toEqual(["Emergency Fund"]);

		// Cash Flow moves below Goals Progress and the reorder is saved while
		// Investments Summary isn't shown.
		const ids: DashboardWidgetId[] = visibleIds(withGoal).filter(
			(id) => id !== "cash_flow",
		);
		ids.splice(ids.indexOf("goals_progress") + 1, 0, "cash_flow");
		const widgetOrder = mergeVisibleDashboardWidgetOrder(
			withGoal.preferences.widgetOrder,
			ids,
		);
		expect(widgetOrder).toContain("investments_summary");
		await putPrefs({
			request: new Request(`${url}/preferences`, {
				method: "PUT",
				body: JSON.stringify({ widgetOrder }),
			}),
			params,
		});

		new AccountService(db).create(
			forecastBudgetId,
			{
				name: "Brokerage",
				type: "inv_brokerage",
				openingBalance: 0,
				openingDate: "2026-03-01",
			},
			"owner",
		);
		const withAccount = await read();
		expect(visibleIds(withAccount)).toEqual(widgetOrder);
		expect(withAccount.payloads.investments_summary?.openAccountCount).toBe(1);
	});
});

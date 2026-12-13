import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { DashboardWidgetId } from "@/lib/contracts/common";
import { DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE } from "@/lib/contracts/dashboard";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import {
	DashboardPreferencesError,
	DashboardPreferencesService,
} from "@/lib/services/dashboard-preferences-service";
import { MemberService } from "@/lib/services/member-service";
import { ServiceError } from "@/lib/services/payee-service";
import { createTestDb } from "../test-utils";

describe("DashboardPreferencesService", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let budgets: BudgetService;
	let members: MemberService;
	let service: DashboardPreferencesService;
	let ownerId: string;
	let editorId: string;
	let viewerId: string;
	let outsiderId: string;
	let zeroBasedBudgetId: string;
	let forecastBudgetId: string;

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
		db = createTestDb();
		budgets = new BudgetService(db);
		members = new MemberService(db);
		service = new DashboardPreferencesService(db);

		ownerId = createUser("owner@example.com");
		editorId = createUser("editor@example.com");
		viewerId = createUser("viewer@example.com");
		outsiderId = createUser("outsider@example.com");

		zeroBasedBudgetId = budgets.create(ownerId, {
			name: "Zero-Based Household",
			mode: "zero_based",
		}).id;
		forecastBudgetId = budgets.create(ownerId, {
			name: "Forecast Household",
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

	it("returns mode-aware defaults before any preference row is persisted", () => {
		expect(service.get(ownerId, zeroBasedBudgetId)).toEqual({
			defaultLandingTab: "auto",
			resolvedLandingTab: "budget",
			widgetOrder: [...DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE.zero_based],
			hiddenWidgetIds: [],
		});
		expect(service.get(ownerId, forecastBudgetId)).toEqual({
			defaultLandingTab: "auto",
			resolvedLandingTab: "dashboard",
			widgetOrder: [...DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE.forecast],
			hiddenWidgetIds: [],
		});
	});

	it("grants full read, write, and reset access to Owner, Editor, and Viewer with strict per-user isolation", () => {
		const ownerUpdated = service.update(ownerId, forecastBudgetId, {
			defaultLandingTab: "reports",
			widgetOrder: [
				"net_worth",
				"goals_progress",
				"budget_snapshot",
				"cash_flow",
				"upcoming_recurring",
				"recent_transactions",
				"accounts_summary",
				"investments_summary",
			],
			hiddenWidgetIds: ["cash_flow", "goals_progress"],
		});
		expect(ownerUpdated.defaultLandingTab).toBe("reports");
		expect(ownerUpdated.resolvedLandingTab).toBe("reports");
		expect(ownerUpdated.widgetOrder[0]).toBe("net_worth");
		expect(ownerUpdated.hiddenWidgetIds).toEqual([
			"cash_flow",
			"goals_progress",
		]);

		// Editor and Viewer on the same Budget remain on mode defaults.
		expect(service.get(editorId, forecastBudgetId).defaultLandingTab).toBe(
			"auto",
		);
		expect(service.get(viewerId, forecastBudgetId).defaultLandingTab).toBe(
			"auto",
		);

		// Editor writes their own layout.
		const editorUpdated = service.update(editorId, forecastBudgetId, {
			defaultLandingTab: "accounts",
			hiddenWidgetIds: ["net_worth"],
		});
		expect(editorUpdated.defaultLandingTab).toBe("accounts");
		expect(editorUpdated.resolvedLandingTab).toBe("accounts");
		expect(editorUpdated.hiddenWidgetIds).toEqual(["net_worth"]);

		// Viewer writes their own layout and landing tab.
		const viewerUpdated = service.update(viewerId, zeroBasedBudgetId, {
			defaultLandingTab: "dashboard",
			widgetOrder: [
				"cash_flow",
				"budget_snapshot",
				"upcoming_recurring",
				"recent_transactions",
				"net_worth",
				"accounts_summary",
				"investments_summary",
			],
			hiddenWidgetIds: ["accounts_summary"],
		});
		expect(viewerUpdated.defaultLandingTab).toBe("dashboard");
		expect(viewerUpdated.resolvedLandingTab).toBe("dashboard");
		expect(viewerUpdated.widgetOrder[0]).toBe("cash_flow");
		expect(viewerUpdated.hiddenWidgetIds).toEqual(["accounts_summary"]);

		// Owner's preferences on forecastBudgetId and zeroBasedBudgetId are untouched.
		expect(service.get(ownerId, forecastBudgetId)).toEqual(ownerUpdated);
		expect(service.get(ownerId, zeroBasedBudgetId).defaultLandingTab).toBe(
			"auto",
		);

		// Resetting Viewer only resets Viewer's preferences on that Budget.
		const viewerReset = service.reset(viewerId, zeroBasedBudgetId);
		expect(viewerReset).toEqual({
			defaultLandingTab: "auto",
			resolvedLandingTab: "budget",
			widgetOrder: [...DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE.zero_based],
			hiddenWidgetIds: [],
		});
		expect(service.get(ownerId, forecastBudgetId)).toEqual(ownerUpdated);
		expect(service.get(editorId, forecastBudgetId)).toEqual(editorUpdated);

		// Resetting Editor only resets Editor's preferences; Owner remains untouched.
		const editorReset = service.reset(editorId, forecastBudgetId);
		expect(editorReset).toEqual({
			defaultLandingTab: "auto",
			resolvedLandingTab: "dashboard",
			widgetOrder: [...DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE.forecast],
			hiddenWidgetIds: [],
		});
		expect(service.get(ownerId, forecastBudgetId)).toEqual(ownerUpdated);

		// Resetting Owner restores Owner's Forecast defaults.
		const ownerReset = service.reset(ownerId, forecastBudgetId);
		expect(ownerReset).toEqual({
			defaultLandingTab: "auto",
			resolvedLandingTab: "dashboard",
			widgetOrder: [...DEFAULT_DASHBOARD_WIDGET_ORDER_BY_MODE.forecast],
			hiddenWidgetIds: [],
		});
		expect(service.get(ownerId, forecastBudgetId)).toEqual(ownerReset);
	});

	it("rejects non-members with 403 and missing budgets with 404 via ServiceError", () => {
		for (const action of [
			() => service.get(outsiderId, zeroBasedBudgetId),
			() =>
				service.update(outsiderId, zeroBasedBudgetId, {
					defaultLandingTab: "reports",
				}),
			() => service.reset(outsiderId, zeroBasedBudgetId),
		]) {
			expect(action).toThrowError(DashboardPreferencesError);
			try {
				action();
			} catch (err) {
				expect(err).toBeInstanceOf(ServiceError);
				expect((err as ServiceError).status).toBe(403);
			}
		}

		for (const action of [
			() => service.get(ownerId, "missing-budget-id"),
			() =>
				service.update(ownerId, "missing-budget-id", {
					defaultLandingTab: "reports",
				}),
			() => service.reset(ownerId, "missing-budget-id"),
		]) {
			try {
				action();
				expect.unreachable("should throw 404");
			} catch (err) {
				expect(err).toBeInstanceOf(ServiceError);
				expect((err as ServiceError).status).toBe(404);
			}
		}
	});

	it("rejects mode-ineligible widgets on write with 422 and strips them defensively on read", () => {
		for (const payload of [
			{
				widgetOrder: [
					"goals_progress",
					"budget_snapshot",
				] as DashboardWidgetId[],
			},
			{ hiddenWidgetIds: ["goals_progress"] as DashboardWidgetId[] },
		]) {
			try {
				service.update(ownerId, zeroBasedBudgetId, payload);
				expect.unreachable(
					"should throw 422 for Forecast-only widget in Zero-Based Mode",
				);
			} catch (err) {
				expect(err).toBeInstanceOf(DashboardPreferencesError);
				expect((err as ServiceError).status).toBe(422);
			}
		}

		// Forecast Mode accepts goals_progress in both widgetOrder and hiddenWidgetIds.
		const forecastUpdated = service.update(ownerId, forecastBudgetId, {
			widgetOrder: ["goals_progress", "budget_snapshot"],
			hiddenWidgetIds: ["goals_progress"],
		});
		expect(forecastUpdated.widgetOrder[0]).toBe("goals_progress");
		expect(forecastUpdated.hiddenWidgetIds).toEqual(["goals_progress"]);

		// If a stored Zero-Based row ever contains goals_progress, get() strips it defensively.
		db.insert(schema.userBudgetDashboardPref)
			.values({
				id: generateId(),
				userId: editorId,
				budgetId: zeroBasedBudgetId,
				defaultLandingTab: "reports",
				widgetOrder: ["goals_progress", "net_worth", "budget_snapshot"],
				hiddenWidgetIds: ["goals_progress", "cash_flow"],
			})
			.run();
		const normalized = service.get(editorId, zeroBasedBudgetId);
		expect(normalized.widgetOrder).not.toContain("goals_progress");
		expect(normalized.widgetOrder.indexOf("net_worth")).toBeLessThan(
			normalized.widgetOrder.indexOf("budget_snapshot"),
		);
		expect(normalized.hiddenWidgetIds).toEqual(["cash_flow"]);
	});

	it("cascade-deletes persisted preferences when the user or budget is deleted", () => {
		service.update(ownerId, zeroBasedBudgetId, {
			defaultLandingTab: "reports",
		});
		service.update(viewerId, zeroBasedBudgetId, {
			defaultLandingTab: "dashboard",
		});
		service.update(viewerId, forecastBudgetId, {
			defaultLandingTab: "recurring",
		});

		// Deleting viewer cascades only viewer's preference rows.
		db.delete(schema.user).where(eq(schema.user.id, viewerId)).run();
		expect(
			db
				.select()
				.from(schema.userBudgetDashboardPref)
				.where(eq(schema.userBudgetDashboardPref.userId, viewerId))
				.all(),
		).toEqual([]);
		expect(
			db
				.select()
				.from(schema.userBudgetDashboardPref)
				.where(eq(schema.userBudgetDashboardPref.userId, ownerId))
				.all(),
		).toHaveLength(1);

		// Deleting the budget cascades remaining preference rows for that budget.
		db.delete(schema.budget)
			.where(eq(schema.budget.id, zeroBasedBudgetId))
			.run();
		expect(
			db
				.select()
				.from(schema.userBudgetDashboardPref)
				.where(eq(schema.userBudgetDashboardPref.budgetId, zeroBasedBudgetId))
				.all(),
		).toEqual([]);
	});
});

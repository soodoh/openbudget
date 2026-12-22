import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode, DashboardWidgetId } from "@/lib/contracts/common";
import type { UpdateDashboardPreferencesInput } from "@/lib/contracts/dashboard";
import {
	BudgetService,
	type FreshStartHooks,
} from "@/lib/services/budget-service";
import { DashboardPreferencesService } from "@/lib/services/dashboard-preferences-service";
import { MemberService } from "@/lib/services/member-service";
import { createTestDb } from "../test-utils";

/** The worked example's saved Forecast Mode order. */
const FORECAST_ORDER: DashboardWidgetId[] = [
	"net_worth",
	"goals_progress",
	"budget_snapshot",
	"cash_flow",
	"upcoming_recurring",
	"recent_transactions",
	"accounts_summary",
	"investments_summary",
];

const ZERO_BASED_ORDER: DashboardWidgetId[] = [
	"net_worth",
	"budget_snapshot",
	"cash_flow",
	"upcoming_recurring",
	"recent_transactions",
	"accounts_summary",
	"investments_summary",
];

describe("Fresh Start Dashboard preferences", () => {
	let db: ReturnType<typeof createTestDb>;
	let budgets: BudgetService;
	let preferences: DashboardPreferencesService;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values(
				["owner", "editor"].map((id) => ({
					id,
					name: id,
					email: `${id}@example.com`,
				})),
			)
			.run();
		budgets = new BudgetService(db);
		preferences = new DashboardPreferencesService(db);
	});

	function createSource(mode: BudgetMode): string {
		const { id } = budgets.create("owner", { name: "Household", mode });
		new MemberService(db).addByEmail(id, {
			email: "editor@example.com",
			role: "editor",
		});
		return id;
	}

	function freshStart(
		sourceId: string,
		mode: BudgetMode,
		hooks?: FreshStartHooks,
	): string {
		return budgets.freshStart(
			"owner",
			sourceId,
			{ name: "Fresh", month: "2026-06", mode },
			hooks,
		).id;
	}

	/** The rows as stored, since reading preferences normalizes them. */
	function storedRows(budgetId: string) {
		return db
			.select()
			.from(schema.userBudgetDashboardPref)
			.where(eq(schema.userBudgetDashboardPref.budgetId, budgetId))
			.orderBy(schema.userBudgetDashboardPref.userId)
			.all();
	}

	function storedOwnerChoices(budgetId: string) {
		return storedRows(budgetId).map(
			({ userId, defaultLandingTab, widgetOrder, hiddenWidgetIds }) => ({
				userId,
				defaultLandingTab,
				widgetOrder,
				hiddenWidgetIds,
			}),
		);
	}

	function save(
		userId: string,
		budgetId: string,
		input: UpdateDashboardPreferencesInput,
	) {
		preferences.update(userId, budgetId, input);
	}

	it.each<[BudgetMode, DashboardWidgetId[]]>([
		["zero_based", ZERO_BASED_ORDER],
		["forecast", FORECAST_ORDER],
	])(
		"copies the initiating user's preferences within %s Mode",
		(mode, order) => {
			const sourceId = createSource(mode);
			save("owner", sourceId, {
				defaultLandingTab: "recurring",
				widgetOrder: order,
				hiddenWidgetIds: ["cash_flow", "net_worth"],
			});
			const sourceRows = storedRows(sourceId);

			const freshId = freshStart(sourceId, mode);

			expect(storedOwnerChoices(freshId)).toEqual([
				{
					userId: "owner",
					defaultLandingTab: "recurring",
					widgetOrder: order,
					hiddenWidgetIds: ["cash_flow", "net_worth"],
				},
			]);
			expect(storedRows(sourceId)).toEqual(sourceRows);
		},
	);

	it("converts the worked example's preferences into Zero-Based Mode", () => {
		const sourceId = createSource("forecast");
		save("owner", sourceId, {
			defaultLandingTab: "reports",
			widgetOrder: FORECAST_ORDER,
			hiddenWidgetIds: ["cash_flow", "goals_progress"],
		});
		save("editor", sourceId, {
			defaultLandingTab: "accounts",
			hiddenWidgetIds: ["net_worth"],
		});
		const sourceRows = storedRows(sourceId);

		const freshId = freshStart(sourceId, "zero_based");

		expect(storedOwnerChoices(freshId)).toEqual([
			{
				userId: "owner",
				defaultLandingTab: "reports",
				widgetOrder: ZERO_BASED_ORDER,
				hiddenWidgetIds: ["cash_flow"],
			},
		]);
		expect(storedRows(sourceId)).toEqual(sourceRows);
	});

	it("inserts Goals Progress at its default position in Forecast Mode", () => {
		const sourceId = createSource("zero_based");
		save("owner", sourceId, {
			defaultLandingTab: "reports",
			widgetOrder: ZERO_BASED_ORDER,
			hiddenWidgetIds: ["cash_flow"],
		});
		const sourceRows = storedRows(sourceId);

		const freshId = freshStart(sourceId, "forecast");

		expect(storedOwnerChoices(freshId)).toEqual([
			{
				userId: "owner",
				defaultLandingTab: "reports",
				widgetOrder: [
					"net_worth",
					"budget_snapshot",
					"cash_flow",
					"goals_progress",
					"upcoming_recurring",
					"recent_transactions",
					"accounts_summary",
					"investments_summary",
				],
				hiddenWidgetIds: ["cash_flow"],
			},
		]);
		expect(storedRows(sourceId)).toEqual(sourceRows);
	});

	it.each<[BudgetMode, BudgetMode, string]>([
		["forecast", "zero_based", "budget"],
		["zero_based", "forecast", "dashboard"],
	])("keeps an Auto landing tab from %s into %s Mode", (from, to, resolved) => {
		const sourceId = createSource(from);
		save("owner", sourceId, { hiddenWidgetIds: ["net_worth"] });

		const freshId = freshStart(sourceId, to);

		expect(preferences.get("owner", freshId)).toMatchObject({
			defaultLandingTab: "auto",
			resolvedLandingTab: resolved,
			hiddenWidgetIds: ["net_worth"],
		});
	});

	it.each<[BudgetMode, BudgetMode, string]>([
		["forecast", "zero_based", "budget"],
		["zero_based", "forecast", "dashboard"],
	])(
		"writes no row from %s into %s Mode when the initiating user saved none",
		(from, to, resolved) => {
			const sourceId = createSource(from);
			save("editor", sourceId, { defaultLandingTab: "accounts" });

			const freshId = freshStart(sourceId, to);

			expect(storedRows(freshId)).toEqual([]);
			expect(preferences.get("owner", freshId)).toMatchObject({
				defaultLandingTab: "auto",
				resolvedLandingTab: resolved,
			});
		},
	);

	it("copies inside the Fresh Start transaction, so a failure leaves no copy", () => {
		const sourceId = createSource("forecast");
		save("owner", sourceId, { defaultLandingTab: "reports" });
		const sourceRows = storedRows(sourceId);
		let copiedInTransaction: unknown;

		expect(() =>
			freshStart(sourceId, "zero_based", {
				afterClone: ({ tx, targetBudgetId }) => {
					copiedInTransaction = tx
						.select()
						.from(schema.userBudgetDashboardPref)
						.where(
							and(
								eq(schema.userBudgetDashboardPref.budgetId, targetBudgetId),
								eq(schema.userBudgetDashboardPref.userId, "owner"),
							),
						)
						.get()?.defaultLandingTab;
					throw new Error("boom");
				},
			}),
		).toThrow("boom");

		expect(copiedInTransaction).toBe("reports");
		expect(db.select().from(schema.userBudgetDashboardPref).all()).toEqual(
			sourceRows,
		);
	});
});

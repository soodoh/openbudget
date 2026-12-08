import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { ForecastLayout, Minor, Month } from "@/lib/contracts/common";
import {
	type ForecastMonthRow,
	type ForecastPlanTarget,
	forecastPlanTargetKey,
} from "@/lib/contracts/forecast";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import { readRolloverStartingBalances } from "@/lib/services/forecast-fresh-start";
import {
	computeForecastMonth,
	ForecastPlanningService,
} from "@/lib/services/forecast-planning-service";
import { ForecastRolloverService } from "@/lib/services/forecast-rollover-settings";
import { ForecastSettingsService } from "@/lib/services/forecast-settings-service";
import { createTestDb } from "../test-utils";

const NOW = new Date("2026-11-20T12:00:00Z");

function carryView({ name, rolloverActive, rolloverCarry }: ForecastMonthRow) {
	return [name, rolloverActive, rolloverCarry];
}

describe("Forecast → Forecast Fresh Start keeps planning settings and Rollover balances", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let budgets: BudgetService;
	let planning: ForecastPlanningService;
	let userId: string;
	let sourceId: string;
	let checkingId: string;

	const travel: ForecastPlanTarget = { kind: "category", categoryId: "travel" };
	const dining: ForecastPlanTarget = { kind: "category", categoryId: "dining" };
	const groceries: ForecastPlanTarget = {
		kind: "category",
		categoryId: "groceries",
	};
	const kids: ForecastPlanTarget = { kind: "category_group", groupId: "kids" };
	const FLEX_BUDGET: ForecastPlanTarget = { kind: "flex_budget" };

	function spend(categoryId: string, date: string, amount: Minor): void {
		db.insert(schema.transaction)
			.values({
				id: generateId(),
				accountId: checkingId,
				categoryId,
				date,
				amount,
			})
			.run();
	}

	function planFrom(target: ForecastPlanTarget, month: Month, amount: Minor) {
		planning.setPlanned(
			sourceId,
			{ target, month, amount, applyToFuture: true },
			"owner",
		);
	}

	function rolloverOn(target: ForecastPlanTarget, startMonth: Month) {
		new ForecastRolloverService(db).setRollover(
			sourceId,
			{ target, enabled: true, startMonth },
			"owner",
			NOW,
		);
	}

	/**
	 * The ticket's worked example in Flex Layout. Nov 2026 Remaining: Travel
	 * +$1,200, Dining −$40, Kids (By Group) +$75, Flex Budget +$30, all with
	 * Rollover on. Groceries is a Flex-bucket Category with its own Rollover on,
	 * which Flex Layout does not apply.
	 */
	beforeEach(() => {
		db = createTestDb();
		budgets = new BudgetService(db);
		planning = new ForecastPlanningService(db);
		userId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "Owner",
				email: `${userId}@example.com`,
				emailVerified: false,
			})
			.run();
		sourceId = budgets.create(userId, {
			name: "Family",
			mode: "forecast",
		}).id;
		checkingId = generateId();
		db.insert(schema.financialAccount)
			.values({
				id: checkingId,
				budgetId: sourceId,
				name: "Checking",
				type: "checking",
				onBudget: true,
			})
			.run();
		db.insert(schema.categoryGroup)
			.values([
				{ id: "income", budgetId: sourceId, name: "Income", kind: "income" },
				{ id: "living", budgetId: sourceId, name: "Living", sortOrder: 1 },
				{
					id: "kids",
					budgetId: sourceId,
					name: "Kids",
					sortOrder: 2,
					budgetingScope: "by_group",
					flexBucket: "non_monthly",
				},
			])
			.run();
		db.insert(schema.category)
			.values([
				{ id: "salary", groupId: "income", name: "Salary" },
				{
					id: "travel",
					groupId: "living",
					name: "Travel",
					sortOrder: 0,
					flexBucket: "non_monthly",
				},
				{
					id: "dining",
					groupId: "living",
					name: "Dining",
					sortOrder: 1,
					flexBucket: "fixed",
				},
				{ id: "groceries", groupId: "living", name: "Groceries", sortOrder: 2 },
				{ id: "allowance", groupId: "kids", name: "Allowance" },
			])
			.run();
		planFrom({ kind: "category", categoryId: "salary" }, "2026-11", 500000);
		planFrom(travel, "2026-11", 120000);
		planFrom(dining, "2026-11", 30000);
		planFrom(kids, "2026-11", 20000);
		planFrom(FLEX_BUDGET, "2026-11", 50000);
		spend("dining", "2026-11-08", -34000);
		spend("allowance", "2026-11-10", -12500);
		spend("groceries", "2026-11-14", -47000);
		for (const target of [travel, dining, kids, FLEX_BUDGET, groceries]) {
			rolloverOn(target, "2026-11");
		}
	});

	it("lists every target with Rollover on, with its Remaining in the month before the Fresh Start month", () => {
		db.insert(schema.category)
			.values({
				id: "gifts",
				groupId: "living",
				name: "Gifts",
				sortOrder: 3,
				flexBucket: "non_monthly",
				isHidden: true,
			})
			.run();
		const gifts: ForecastPlanTarget = { kind: "category", categoryId: "gifts" };
		const allowance: ForecastPlanTarget = {
			kind: "category",
			categoryId: "allowance",
		};
		rolloverOn(gifts, "2026-11");
		rolloverOn(allowance, "2026-11");

		// Rows of the active Flex Layout first (Fixed, then Non-Monthly with the
		// hidden $0 Gifts, then the Flex Budget), then targets that are not
		// rows, from their own Rollover: Groceries is part of the Flex Budget
		// and Allowance is suspended under Kids (By Group).
		expect(
			readRolloverStartingBalances(db, sourceId, "2026-12", "owner"),
		).toEqual([
			{
				target: dining,
				name: "Dining",
				groupName: "Living",
				currentBalance: -4000,
			},
			{
				target: travel,
				name: "Travel",
				groupName: "Living",
				currentBalance: 120000,
			},
			{ target: gifts, name: "Gifts", groupName: "Living", currentBalance: 0 },
			{ target: kids, name: "Kids", groupName: "Kids", currentBalance: 7500 },
			{
				target: FLEX_BUDGET,
				name: "Flex Budget",
				groupName: null,
				currentBalance: 3000,
			},
			{
				target: groceries,
				name: "Groceries",
				groupName: "Living",
				currentBalance: -47000,
			},
			{
				target: allowance,
				name: "Allowance",
				groupName: "Kids",
				currentBalance: -12500,
			},
		]);
	});

	it("lets only an Owner read the Rollover balances", () => {
		for (const role of ["editor", "viewer"] as const) {
			expect(() =>
				readRolloverStartingBalances(db, sourceId, "2026-12", role),
			).toThrow(expect.objectContaining({ status: 403 }));
		}
	});

	it("runs the worked example: current balances with Dining changed to $0 become the new budget's first prior carries", () => {
		const sourceNovember = planning.getMonth(sourceId, "2026-11");
		const current = readRolloverStartingBalances(
			db,
			sourceId,
			"2026-12",
			"owner",
		);
		const chosen: Record<string, Minor> = Object.fromEntries(
			current.map(({ target, currentBalance }) => [
				forecastPlanTargetKey(target),
				currentBalance,
			]),
		);
		chosen[forecastPlanTargetKey(dining)] = 0;

		const created = budgets.freshStart(userId, sourceId, {
			name: "Family 2027",
			month: "2026-12",
			rolloverStartingBalances: chosen,
		});
		const withZeroBalances = budgets.freshStart(userId, sourceId, {
			name: "Family 2027 (no carries)",
			month: "2026-12",
		});

		const december = planning.getMonth(created.id, "2026-12");
		expect(
			december.rows.filter((row) => row.groupKind === "expense").map(carryView),
		).toEqual([
			["Dining", true, 0],
			["Travel", true, 120000],
			["Kids", true, 7500],
			["Flex Budget", true, 3000],
		]);
		expect(december.totals).toEqual(
			planning.getMonth(withZeroBalances.id, "2026-12").totals,
		);
		expect(planning.getMonth(sourceId, "2026-11")).toEqual(sourceNovember);
	});

	it("keeps the Forecast Layout, By Group settings, Flex Buckets, and Rollover flags of the source budget", () => {
		new ForecastSettingsService(db).setLayout(
			sourceId,
			{ layout: "category" },
			"owner",
			NOW,
		);

		const created = budgets.freshStart(userId, sourceId, {
			name: "Family 2027",
			month: "2026-12",
		});

		const settingsIn = (budgetId: string, layout: ForecastLayout) =>
			computeForecastMonth(db, budgetId, layout, "2026-12").rows.map(
				({ name, target, flexBucket, rolloverActive }) => [
					name,
					target.kind,
					flexBucket,
					rolloverActive,
				],
			);
		expect(planning.getMonth(created.id, "2026-12").layout).toBe("category");
		expect(settingsIn(created.id, "category")).toEqual([
			["Salary", "category", null, false],
			["Travel", "category", "non_monthly", true],
			["Dining", "category", "fixed", true],
			["Groceries", "category", "flex", true],
			["Kids", "category_group", "non_monthly", true],
		]);
		expect(settingsIn(created.id, "category")).toEqual(
			settingsIn(sourceId, "category"),
		);
		expect(settingsIn(created.id, "flex")).toEqual(
			settingsIn(sourceId, "flex"),
		);
	});

	it("starts every carried Rollover at $0 when confirmed without balances", () => {
		const created = budgets.freshStart(userId, sourceId, {
			name: "Family 2027",
			month: "2026-12",
		});

		expect(
			planning
				.getMonth(created.id, "2026-12")
				.rows.filter((row) => row.groupKind === "expense")
				.map(carryView),
		).toEqual([
			["Dining", true, 0],
			["Travel", true, 0],
			["Kids", true, 0],
			["Flex Budget", true, 0],
		]);
	});
});

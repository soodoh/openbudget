import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { ForecastLayout, Minor, Month } from "@/lib/contracts/common";
import type {
	ForecastMonthSummary,
	ForecastPlanTarget,
} from "@/lib/contracts/forecast";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { ForecastSettingsService } from "@/lib/services/forecast-settings-service";
import { createTestDb } from "../test-utils";

// 2026-03-01 05:00 UTC is still 2026-02-28 in Los Angeles.
const NOW = new Date("2026-03-01T05:00:00Z");
const FLEX_BUDGET: ForecastPlanTarget = { kind: "flex_budget" };

function rowSummary(summary: ForecastMonthSummary) {
	return summary.rows.map(({ name, flexBucket, planned, actual }) => ({
		name,
		flexBucket,
		planned,
		actual,
	}));
}

describe("Flex Layout", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let planning: ForecastPlanningService;
	let settings: ForecastSettingsService;
	let budgetId: string;
	let checkingId: string;
	let expenseGroupId: string;
	let salaryId: string;
	let rentId: string;
	let diningId: string;
	let funId: string;

	function seedBudget(forecastLayout: ForecastLayout): void {
		const userId = generateId();
		budgetId = generateId();
		checkingId = generateId();
		const incomeGroupId = generateId();
		expenseGroupId = generateId();
		salaryId = generateId();
		rentId = generateId();
		diningId = generateId();
		funId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "Planner",
				email: `${userId}@example.com`,
				emailVerified: false,
			})
			.run();
		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: "Forecast Budget",
				mode: "forecast",
				timezone: "America/Los_Angeles",
				forecastLayout,
				flexLayoutInitialized: forecastLayout === "flex",
				createdBy: userId,
			})
			.run();
		db.insert(schema.financialAccount)
			.values({
				id: checkingId,
				budgetId,
				name: "Checking",
				type: "checking",
				onBudget: true,
			})
			.run();
		db.insert(schema.categoryGroup)
			.values([
				{
					id: incomeGroupId,
					budgetId,
					name: "Income",
					kind: "income",
					sortOrder: 0,
				},
				{
					id: expenseGroupId,
					budgetId,
					name: "Living",
					kind: "expense",
					sortOrder: 1,
				},
			])
			.run();
		db.insert(schema.category)
			.values([
				{ id: salaryId, groupId: incomeGroupId, name: "Salary", sortOrder: 0 },
				{ id: rentId, groupId: expenseGroupId, name: "Rent", sortOrder: 0 },
				{ id: diningId, groupId: expenseGroupId, name: "Dining", sortOrder: 1 },
				{ id: funId, groupId: expenseGroupId, name: "Fun", sortOrder: 2 },
			])
			.run();
	}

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

	function planFromJanuary(categoryId: string, amount: Minor): void {
		planning.setPlanned(
			budgetId,
			{
				target: { kind: "category", categoryId },
				month: "2026-01",
				amount,
				applyToFuture: true,
			},
			"owner",
		);
	}

	function setLayout(layout: ForecastLayout) {
		return settings.setLayout(budgetId, { layout }, "editor", NOW);
	}

	const month = (m: Month = "2026-02") => planning.getMonth(budgetId, m);

	beforeEach(() => {
		db = createTestDb();
		planning = new ForecastPlanningService(db);
		settings = new ForecastSettingsService(db);
	});

	it("runs the worked example: seeds the Flex Budget once and keeps every Planned amount across switches", () => {
		seedBudget("category");
		planFromJanuary(salaryId, 300000);
		planFromJanuary(rentId, 150000);
		planFromJanuary(diningId, 30000);
		planFromJanuary(funId, 20000);
		settings.setFlexBucket(
			budgetId,
			{ target: { kind: "category", categoryId: rentId }, bucket: "fixed" },
			"editor",
		);
		spend(diningId, "2026-02-10", -12000);
		spend(funId, "2026-02-11", -3000);

		expect(setLayout("flex")).toEqual({
			layout: "flex",
			seededFlexBudget: { month: "2026-02", amount: 50000 },
		});
		expect(month("2026-01").rows.at(-1)).toMatchObject({
			target: FLEX_BUDGET,
			planned: 0,
		});
		expect(month().layout).toBe("flex");
		expect(rowSummary(month())).toEqual([
			{ name: "Salary", flexBucket: null, planned: 300000, actual: 0 },
			{ name: "Rent", flexBucket: "fixed", planned: 150000, actual: 0 },
			{
				name: "Flex Budget",
				flexBucket: "flex",
				planned: 50000,
				actual: 15000,
			},
		]);
		expect(month("2027-06").rows.at(-1)?.planned).toBe(50000);

		const flexEdit = {
			target: FLEX_BUDGET,
			month: "2026-02",
			amount: 60000,
			applyToFuture: true,
		};
		expect(planning.previewPlanned(budgetId, flexEdit, "editor")).toEqual({
			overwrittenMonths: { count: 0, months: [] },
		});
		planning.setPlanned(budgetId, flexEdit, "editor");
		expect(month().rows.at(-1)).toMatchObject({
			planned: 60000,
			actual: 15000,
			remaining: 45000,
		});
		expect(month().totals).toMatchObject({
			expectedIncome: 300000,
			plannedExpenses: 210000,
			leftToBudget: 90000,
		});

		expect(setLayout("category")).toEqual({
			layout: "category",
			seededFlexBudget: null,
		});
		expect(rowSummary(month())).toEqual([
			{ name: "Salary", flexBucket: null, planned: 300000, actual: 0 },
			{ name: "Rent", flexBucket: "fixed", planned: 150000, actual: 0 },
			{ name: "Dining", flexBucket: "flex", planned: 30000, actual: 12000 },
			{ name: "Fun", flexBucket: "flex", planned: 20000, actual: 3000 },
		]);
		expect(month().totals.leftToBudget).toBe(100000);

		expect(setLayout("flex").seededFlexBudget).toBeNull();
		expect(month().rows.at(-1)).toMatchObject({
			target: FLEX_BUDGET,
			planned: 60000,
		});
		expect(month().totals.leftToBudget).toBe(90000);
	});

	it("seeds the Flex Budget with a hidden Flex-bucket Category's Planned", () => {
		seedBudget("category");
		planFromJanuary(diningId, 30000);
		planFromJanuary(funId, 20000);
		db.update(schema.category)
			.set({ isHidden: true })
			.where(eq(schema.category.id, funId))
			.run();

		expect(month().hiddenActiveCategories.map((row) => row.name)).toEqual([
			"Fun",
		]);
		expect(month().totals.plannedExpenses).toBe(50000);
		expect(setLayout("flex").seededFlexBudget).toEqual({
			month: "2026-02",
			amount: 50000,
		});
	});

	it("starts a new Forecast Mode budget in Flex Layout with every expense Category in the Flex bucket, and never seeds it", () => {
		const userId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "Owner",
				email: "owner@example.com",
				emailVerified: false,
			})
			.run();
		budgetId = new BudgetService(db).create(userId, {
			name: "Fresh Forecast",
			mode: "forecast",
			template: "standard",
			timezone: "America/Los_Angeles",
		}).id;

		const flex = month();
		expect(flex.layout).toBe("flex");
		expect(flex.rows.map(({ name, flexBucket }) => [name, flexBucket])).toEqual(
			[
				["Paycheck", null],
				["Interest & Dividends", null],
				["Other Income", null],
				["Flex Budget", "flex"],
			],
		);

		setLayout("category");
		const expenseRows = month().rows.filter(
			(row) => row.groupKind === "expense",
		);
		expect(expenseRows).toHaveLength(11);
		expect(new Set(expenseRows.map((row) => row.flexBucket))).toEqual(
			new Set(["flex"]),
		);
		const groceries = expenseRows.find((row) => row.name === "Groceries");
		planning.setPlanned(
			budgetId,
			{
				target: groceries?.target ?? FLEX_BUDGET,
				month: "2026-02",
				amount: 40000,
			},
			"owner",
		);

		expect(setLayout("flex").seededFlexBudget).toBeNull();
		expect(month().rows.at(-1)).toMatchObject({
			target: FLEX_BUDGET,
			planned: 0,
		});
	});

	it("shows Fixed then Non-Monthly rows and rolls every Flex-bucket Category's Actual, hidden ones included, into the Flex Budget row", () => {
		seedBudget("flex");
		const giftsId = generateId();
		db.insert(schema.category)
			.values({
				id: giftsId,
				groupId: expenseGroupId,
				name: "Gifts",
				sortOrder: 3,
				isHidden: true,
			})
			.run();
		const setBucket = (categoryId: string, bucket: "fixed" | "non_monthly") =>
			settings.setFlexBucket(
				budgetId,
				{ target: { kind: "category", categoryId }, bucket },
				"owner",
			);
		setBucket(diningId, "non_monthly");
		setBucket(rentId, "fixed");
		planFromJanuary(rentId, 150000);
		planFromJanuary(diningId, 20000);
		planFromJanuary(funId, 99999);
		spend(funId, "2026-02-03", -4000);
		spend(giftsId, "2026-02-04", -2500);

		const summary = month();

		expect(rowSummary(summary)).toEqual([
			{ name: "Salary", flexBucket: null, planned: 0, actual: 0 },
			{ name: "Rent", flexBucket: "fixed", planned: 150000, actual: 0 },
			{ name: "Dining", flexBucket: "non_monthly", planned: 20000, actual: 0 },
			{ name: "Flex Budget", flexBucket: "flex", planned: 0, actual: 6500 },
		]);
		expect(summary.hiddenActiveCategories).toEqual([]);
		expect(summary.totals).toMatchObject({
			plannedExpenses: 170000,
			actualExpenses: 6500,
		});
	});

	it("rejects a Flex Bucket on an income Category and a Flex Budget edit in Category Layout", () => {
		seedBudget("category");

		expect(() =>
			settings.setFlexBucket(
				budgetId,
				{ target: { kind: "category", categoryId: salaryId }, bucket: "fixed" },
				"owner",
			),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(() =>
			planning.setPlanned(
				budgetId,
				{ target: FLEX_BUDGET, month: "2026-02", amount: 50000 },
				"owner",
			),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(month().rows[0]).toMatchObject({ name: "Salary", flexBucket: null });
	});
});

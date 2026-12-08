import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type {
	BudgetingScope,
	FlexBucket,
	ForecastLayout,
	Minor,
	Month,
} from "@/lib/contracts/common";
import type {
	ForecastMonthSummary,
	ForecastPlanTarget,
} from "@/lib/contracts/forecast";
import { generateId } from "@/lib/id";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { ForecastSettingsService } from "@/lib/services/forecast-settings-service";
import { createTestDb } from "../test-utils";

const NOW = new Date("2026-02-15T12:00:00Z");

function rowSummary(summary: ForecastMonthSummary) {
	return summary.rows.map(({ name, flexBucket, planned, actual }) => ({
		name,
		flexBucket,
		planned,
		actual,
	}));
}

describe("Group-Level Budgeting", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let planning: ForecastPlanningService;
	let settings: ForecastSettingsService;
	let budgetId: string;
	let checkingId: string;
	let incomeGroupId: string;
	let kidsId: string;
	let salaryId: string;
	let schoolId: string;
	let toysId: string;
	let kids: ForecastPlanTarget;

	function seedBudget(): void {
		const userId = generateId();
		budgetId = generateId();
		checkingId = generateId();
		incomeGroupId = generateId();
		kidsId = generateId();
		salaryId = generateId();
		schoolId = generateId();
		toysId = generateId();
		kids = { kind: "category_group", groupId: kidsId };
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
				timezone: "UTC",
				forecastLayout: "category",
				flexLayoutInitialized: true,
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
				{ id: kidsId, budgetId, name: "Kids", kind: "expense", sortOrder: 1 },
			])
			.run();
		db.insert(schema.category)
			.values([
				{ id: salaryId, groupId: incomeGroupId, name: "Salary", sortOrder: 0 },
				{ id: schoolId, groupId: kidsId, name: "School", sortOrder: 0 },
				{ id: toysId, groupId: kidsId, name: "Toys", sortOrder: 1 },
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

	function plan(target: ForecastPlanTarget, amount: Minor): void {
		planning.setPlanned(
			budgetId,
			{ target, month: "2026-02", amount, applyToFuture: true },
			"editor",
		);
	}

	function setBucket(target: ForecastPlanTarget, bucket: FlexBucket): void {
		if (target.kind === "flex_budget") throw new Error("No Flex Bucket");
		settings.setFlexBucket(budgetId, { target, bucket }, "editor");
	}

	function setScope(groupId: string, scope: BudgetingScope) {
		return settings.setBudgetingScope(budgetId, { groupId, scope }, "editor");
	}

	function setLayout(layout: ForecastLayout): void {
		settings.setLayout(budgetId, { layout }, "editor", NOW);
	}

	const month = (m: Month = "2026-02") => planning.getMonth(budgetId, m);

	/** School (Fixed, $100 Planned, $90 Actual), Toys (Flex, $50, $70). */
	function seedWorkedExample(): void {
		seedBudget();
		setBucket({ kind: "category", categoryId: schoolId }, "fixed");
		plan({ kind: "category", categoryId: schoolId }, 10000);
		plan({ kind: "category", categoryId: toysId }, 5000);
		spend(schoolId, "2026-02-03", -9000);
		spend(toysId, "2026-02-04", -7000);
	}

	beforeEach(() => {
		db = createTestDb();
		planning = new ForecastPlanningService(db);
		settings = new ForecastSettingsService(db);
	});

	it("runs the worked example: Kids By Group plans as one row in both layouts and switches back losslessly", () => {
		seedWorkedExample();

		expect(setScope(kidsId, "by_group")).toEqual({
			groupId: kidsId,
			scope: "by_group",
		});
		plan(kids, 20000);
		setBucket(kids, "non_monthly");

		expect(rowSummary(month())).toEqual([
			{ name: "Salary", flexBucket: null, planned: 0, actual: 0 },
			{
				name: "Kids",
				flexBucket: "non_monthly",
				planned: 20000,
				actual: 16000,
			},
		]);
		expect(month().rows[1]).toMatchObject({
			target: kids,
			groupId: kidsId,
			groupName: "Kids",
			remaining: 4000,
		});
		expect(month().totals.plannedExpenses).toBe(20000);

		setLayout("flex");
		expect(rowSummary(month())).toEqual([
			{ name: "Salary", flexBucket: null, planned: 0, actual: 0 },
			{
				name: "Kids",
				flexBucket: "non_monthly",
				planned: 20000,
				actual: 16000,
			},
			{ name: "Flex Budget", flexBucket: "flex", planned: 0, actual: 0 },
		]);
		expect(month().totals.plannedExpenses).toBe(20000);

		setLayout("category");
		setScope(kidsId, "by_category");
		expect(rowSummary(month())).toEqual([
			{ name: "Salary", flexBucket: null, planned: 0, actual: 0 },
			{ name: "School", flexBucket: "fixed", planned: 10000, actual: 9000 },
			{ name: "Toys", flexBucket: "flex", planned: 5000, actual: 7000 },
		]);
		expect(month().totals.plannedExpenses).toBe(15000);

		setScope(kidsId, "by_group");
		expect(rowSummary(month())[1]).toEqual({
			name: "Kids",
			flexBucket: "non_monthly",
			planned: 20000,
			actual: 16000,
		});
	});

	it("rolls a Flex-bucket By Group group's Actual into the Flex Budget and leaves its own Planned out of Planned Expenses in Flex Layout", () => {
		seedWorkedExample();
		setScope(kidsId, "by_group");
		plan(kids, 20000);
		setLayout("flex");
		plan({ kind: "flex_budget" }, 30000);

		expect(rowSummary(month())).toEqual([
			{ name: "Salary", flexBucket: null, planned: 0, actual: 0 },
			{
				name: "Flex Budget",
				flexBucket: "flex",
				planned: 30000,
				actual: 16000,
			},
		]);
		expect(month().totals).toMatchObject({
			plannedExpenses: 30000,
			actualExpenses: 16000,
		});
	});

	it("lists each Category under a By Group row with its own Flex Bucket, suspended Planned, and Actual, outside the totals", () => {
		seedWorkedExample();
		setScope(kidsId, "by_group");
		plan(kids, 20000);
		setBucket(kids, "non_monthly");
		const children = [
			{
				categoryId: schoolId,
				name: "School",
				flexBucket: "fixed",
				planned: 10000,
				actual: 9000,
			},
			{
				categoryId: toysId,
				name: "Toys",
				flexBucket: "flex",
				planned: 5000,
				actual: 7000,
			},
		];

		expect(month().rows[1]).toMatchObject({ target: kids, children });
		expect(month().rows[0].children).toBeUndefined();
		expect(month().totals.plannedExpenses).toBe(20000);

		setLayout("flex");
		expect(month().rows[1]).toMatchObject({ target: kids, children });
		expect(month().rows[2].children).toBeUndefined();
		expect(month().totals.plannedExpenses).toBe(20000);
	});

	it("lists a hidden By Group group with Planned but no Actual in hiddenActiveCategories and counts its Planned", () => {
		seedBudget();
		setScope(kidsId, "by_group");
		plan(kids, 20000);
		db.update(schema.categoryGroup)
			.set({ isHidden: true })
			.where(eq(schema.categoryGroup.id, kidsId))
			.run();

		expect(month().rows.map((row) => row.name)).toEqual(["Salary"]);
		expect(month().hiddenActiveCategories).toEqual([
			expect.objectContaining({ target: kids, planned: 20000, actual: 0 }),
		]);
		expect(month().totals.plannedExpenses).toBe(20000);
	});

	it("rejects switching an income group to By Group and changes nothing", () => {
		seedBudget();
		plan({ kind: "category", categoryId: salaryId }, 300000);

		expect(() => setScope(incomeGroupId, "by_group")).toThrow(
			expect.objectContaining({ status: 422 }),
		);
		expect(month().rows[0]).toMatchObject({
			target: { kind: "category", categoryId: salaryId },
			planned: 300000,
		});
		expect(month().totals.expectedIncome).toBe(300000);
	});
});

import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { FlexBucket, Minor, Month } from "@/lib/contracts/common";
import type {
	ForecastMonthRow,
	ForecastPlanTarget,
} from "@/lib/contracts/forecast";
import { generateId } from "@/lib/id";
import { CategoryService } from "@/lib/services/category-service";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { ForecastRolloverService } from "@/lib/services/forecast-rollover-settings";
import { ForecastSettingsService } from "@/lib/services/forecast-settings-service";
import { createTestDb } from "../test-utils";

// 2027-01-01 09:00 UTC is 01:00 on Jan 1 in Los Angeles.
const NEW_YEAR = new Date("2027-01-01T09:00:00Z");

function rolloverView(row: ForecastMonthRow | undefined) {
	if (!row) throw new Error("Expected a row");
	const { rolloverActive, rolloverCarry, planned, actual, remaining } = row;
	return { rolloverActive, rolloverCarry, planned, actual, remaining };
}

describe("Forecast Rollover on Categories", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let planning: ForecastPlanningService;
	let rollover: ForecastRolloverService;
	let budgetId: string;
	let checkingId: string;
	let expenseGroupId: string;
	let salaryId: string;
	let diningId: string;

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

	function planFrom(categoryId: string, month: Month, amount: Minor): void {
		planning.setPlanned(
			budgetId,
			{
				target: { kind: "category", categoryId },
				month,
				amount,
				applyToFuture: true,
			},
			"owner",
		);
	}

	const month = (m: Month) => planning.getMonth(budgetId, m);
	const rowOf = (m: Month, name: string) =>
		month(m).rows.find((row) => row.name === name);

	beforeEach(() => {
		db = createTestDb();
		planning = new ForecastPlanningService(db);
		rollover = new ForecastRolloverService(db);
		const userId = generateId();
		budgetId = generateId();
		checkingId = generateId();
		const incomeGroupId = generateId();
		expenseGroupId = generateId();
		salaryId = generateId();
		diningId = generateId();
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
				forecastLayout: "category",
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
				{ id: diningId, groupId: expenseGroupId, name: "Dining", sortOrder: 0 },
			])
			.run();
	});

	it("runs the worked example: signed Rollover crosses the year boundary and a disable keeps earlier months", () => {
		planFrom(salaryId, "2026-11", 500000);
		planFrom(diningId, "2026-11", 30000);
		spend(diningId, "2026-11-12", -40000);
		spend(diningId, "2026-12-05", -20000);
		rollover.setRollover(
			budgetId,
			{
				target: { kind: "category", categoryId: diningId },
				enabled: true,
				startMonth: "2026-11",
				startBalance: 5000,
			},
			"editor",
			NEW_YEAR,
		);

		expect(rolloverView(rowOf("2026-10", "Dining"))).toEqual({
			rolloverActive: false,
			rolloverCarry: 0,
			planned: 0,
			actual: 0,
			remaining: 0,
		});
		expect(rolloverView(rowOf("2026-11", "Dining"))).toEqual({
			rolloverActive: true,
			rolloverCarry: 5000,
			planned: 30000,
			actual: 40000,
			remaining: -5000,
		});
		expect(rolloverView(rowOf("2026-12", "Dining"))).toEqual({
			rolloverActive: true,
			rolloverCarry: -5000,
			planned: 30000,
			actual: 20000,
			remaining: 5000,
		});
		expect(rolloverView(rowOf("2027-01", "Dining"))).toEqual({
			rolloverActive: true,
			rolloverCarry: 5000,
			planned: 30000,
			actual: 0,
			remaining: 35000,
		});

		const disabled = rollover.setRollover(
			budgetId,
			{ target: { kind: "category", categoryId: diningId }, enabled: false },
			"editor",
			NEW_YEAR,
		);

		expect(disabled.settings).toEqual({
			enabled: false,
			startMonth: "2026-11",
			startBalance: 5000,
			disabledFromMonth: "2027-01",
			earlierPeriods: [],
		});
		expect(rowOf("2027-01", "Dining")).toMatchObject({
			rolloverActive: false,
			rolloverCarry: 0,
			remaining: 30000,
		});
		expect(rowOf("2026-12", "Dining")?.remaining).toBe(5000);
		expect(rowOf("2026-11", "Dining")?.remaining).toBe(-5000);
		for (const m of ["2026-11", "2026-12", "2027-01"]) {
			expect(month(m).totals).toMatchObject({
				expectedIncome: 500000,
				plannedExpenses: 30000,
				leftToBudget: 470000,
			});
		}
	});

	it("re-enables Rollover after a disable without changing the earlier enabled months, carrying nothing through the gap", () => {
		const dining = { kind: "category", categoryId: diningId } as const;
		planFrom(diningId, "2026-11", 30000);
		spend(diningId, "2026-11-12", -40000);
		spend(diningId, "2026-12-05", -20000);
		rollover.setRollover(
			budgetId,
			{
				target: dining,
				enabled: true,
				startMonth: "2026-11",
				startBalance: 5000,
			},
			"owner",
			NEW_YEAR,
		);
		rollover.setRollover(
			budgetId,
			{ target: dining, enabled: false, disabledFromMonth: "2027-01" },
			"owner",
			NEW_YEAR,
		);
		const before = ["2026-11", "2026-12"].map((m) =>
			rolloverView(rowOf(m, "Dining")),
		);

		const reenabled = rollover.setRollover(
			budgetId,
			{
				target: dining,
				enabled: true,
				startMonth: "2027-03",
				startBalance: 1000,
			},
			"owner",
			NEW_YEAR,
		);

		expect(reenabled.settings).toEqual({
			enabled: true,
			startMonth: "2027-03",
			startBalance: 1000,
			disabledFromMonth: null,
			earlierPeriods: [
				{ startMonth: "2026-11", startBalance: 5000, endMonth: "2027-01" },
			],
		});
		expect(
			["2026-11", "2026-12"].map((m) => rolloverView(rowOf(m, "Dining"))),
		).toEqual(before);
		expect(before.map((view) => view.remaining)).toEqual([-5000, 5000]);
		for (const m of ["2027-01", "2027-02"]) {
			expect(rowOf(m, "Dining")).toMatchObject({
				rolloverActive: false,
				rolloverCarry: 0,
				remaining: 30000,
			});
		}
		expect(rolloverView(rowOf("2027-03", "Dining"))).toEqual({
			rolloverActive: true,
			rolloverCarry: 1000,
			planned: 30000,
			actual: 0,
			remaining: 31000,
		});
		expect(rowOf("2027-04", "Dining")?.rolloverCarry).toBe(31000);
	});

	it("re-enables Rollover from a month inside the earlier period, keeping only the months before it", () => {
		const dining = { kind: "category", categoryId: diningId } as const;
		planFrom(diningId, "2026-11", 30000);
		spend(diningId, "2026-11-12", -40000);
		rollover.setRollover(
			budgetId,
			{
				target: dining,
				enabled: true,
				startMonth: "2026-11",
				startBalance: 5000,
			},
			"owner",
			NEW_YEAR,
		);

		rollover.setRollover(
			budgetId,
			{ target: dining, enabled: true, startMonth: "2026-12" },
			"owner",
			NEW_YEAR,
		);

		expect(rowOf("2026-11", "Dining")).toMatchObject({
			rolloverActive: true,
			rolloverCarry: 5000,
			remaining: -5000,
		});
		expect(rowOf("2026-12", "Dining")).toMatchObject({
			rolloverActive: true,
			rolloverCarry: 0,
			remaining: 30000,
		});
	});

	it("lists a hidden Category with no Planned or Actual but a Rollover balance in hiddenActiveCategories", () => {
		const giftsId = generateId();
		const oldHobbyId = generateId();
		db.insert(schema.category)
			.values([
				{
					id: giftsId,
					groupId: expenseGroupId,
					name: "Gifts",
					sortOrder: 1,
					isHidden: true,
				},
				{
					id: oldHobbyId,
					groupId: expenseGroupId,
					name: "Old Hobby",
					sortOrder: 2,
					isHidden: true,
				},
			])
			.run();
		for (const [categoryId, startBalance] of [
			[giftsId, 2000],
			[oldHobbyId, 0],
		] as const) {
			rollover.setRollover(
				budgetId,
				{
					target: { kind: "category", categoryId },
					enabled: true,
					startMonth: "2026-11",
					startBalance,
				},
				"owner",
				NEW_YEAR,
			);
		}

		const summary = month("2026-12");

		expect(summary.rows.map((row) => row.name)).toEqual(["Salary", "Dining"]);
		expect(summary.hiddenActiveCategories).toEqual([
			{
				target: { kind: "category", categoryId: giftsId },
				name: "Gifts",
				groupId: expenseGroupId,
				groupName: "Living",
				groupKind: "expense",
				flexBucket: "flex",
				planned: 0,
				actual: 0,
				rolloverActive: true,
				rolloverCarry: 2000,
				remaining: 2000,
			},
		]);
		expect(summary.totals.leftToBudget).toBe(0);
	});

	it("starts new Non-Monthly Categories with Rollover on from the current month and Fixed and Flex ones with it off", () => {
		const categories = new CategoryService(db);
		const create = (name: string, flexBucket?: FlexBucket) =>
			categories.createCategory(
				budgetId,
				expenseGroupId,
				{ name, flexBucket },
				NEW_YEAR,
			);
		create("Car Repair", "non_monthly");
		create("Rent", "fixed");
		create("Fun", "flex");
		create("Coffee");

		const active = (m: Month) =>
			Object.fromEntries(
				month(m).rows.map((row) => [row.name, row.rolloverActive]),
			);
		expect(active("2026-12")).toMatchObject({ "Car Repair": false });
		expect(active("2027-01")).toEqual({
			Salary: false,
			Dining: false,
			"Car Repair": true,
			Rent: false,
			Fun: false,
			Coffee: false,
		});
		expect(month("2027-01").rows.find((r) => r.name === "Rent")).toMatchObject({
			flexBucket: "fixed",
		});
	});

	it("applies the Flex Bucket Rollover default only until Rollover is set explicitly", () => {
		const settings = new ForecastSettingsService(db);
		const setBucket = (categoryId: string, bucket: FlexBucket) =>
			settings.setFlexBucket(
				budgetId,
				{ target: { kind: "category", categoryId }, bucket },
				"owner",
				NEW_YEAR,
			);
		planFrom(diningId, "2027-01", 10000);

		setBucket(diningId, "non_monthly");
		expect(rowOf("2027-01", "Dining")).toMatchObject({
			rolloverActive: true,
			rolloverCarry: 0,
		});
		expect(rowOf("2027-02", "Dining")).toMatchObject({
			rolloverActive: true,
			rolloverCarry: 10000,
			remaining: 20000,
		});

		setBucket(diningId, "fixed");
		expect(rowOf("2027-01", "Dining")?.rolloverActive).toBe(false);

		rollover.setRollover(
			budgetId,
			{
				target: { kind: "category", categoryId: diningId },
				enabled: true,
				startMonth: "2027-01",
			},
			"owner",
			NEW_YEAR,
		);
		setBucket(diningId, "flex");
		setBucket(diningId, "fixed");
		expect(rowOf("2027-02", "Dining")).toMatchObject({
			rolloverActive: true,
			rolloverCarry: 10000,
		});
	});

	it("ignores a Flex-bucket Category's own Rollover in Flex Layout but keeps it for Category Layout", () => {
		const settings = new ForecastSettingsService(db);
		const carRepairId = generateId();
		db.insert(schema.category)
			.values({
				id: carRepairId,
				groupId: expenseGroupId,
				name: "Car Repair",
				sortOrder: 1,
			})
			.run();
		settings.setFlexBucket(
			budgetId,
			{
				target: { kind: "category", categoryId: carRepairId },
				bucket: "non_monthly",
			},
			"owner",
			new Date("2026-12-15T12:00:00Z"),
		);
		planFrom(diningId, "2026-12", 30000);
		planFrom(carRepairId, "2026-12", 10000);
		spend(diningId, "2026-12-05", -20000);
		rollover.setRollover(
			budgetId,
			{
				target: { kind: "category", categoryId: diningId },
				enabled: true,
				startMonth: "2026-12",
			},
			"owner",
			NEW_YEAR,
		);
		settings.setLayout(budgetId, { layout: "flex" }, "owner", NEW_YEAR);

		const flexJanuary = month("2027-01");
		expect(
			flexJanuary.rows.map(({ name, rolloverActive, remaining }) => ({
				name,
				rolloverActive,
				remaining,
			})),
		).toEqual([
			{ name: "Salary", rolloverActive: false, remaining: 0 },
			{ name: "Car Repair", rolloverActive: true, remaining: 20000 },
			{ name: "Flex Budget", rolloverActive: false, remaining: 30000 },
		]);

		settings.setLayout(budgetId, { layout: "category" }, "owner", NEW_YEAR);
		expect(rowOf("2027-01", "Dining")).toMatchObject({
			rolloverActive: true,
			rolloverCarry: 10000,
			remaining: 40000,
		});
	});
});

describe("Forecast Rollover on By Group groups and the Flex Budget", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let planning: ForecastPlanningService;
	let rollover: ForecastRolloverService;
	let settings: ForecastSettingsService;
	let budgetId: string;
	let checkingId: string;
	let diningId: string;
	let kidsId: string;
	let allowanceId: string;
	let toysId: string;

	const dining = (): ForecastPlanTarget => ({
		kind: "category",
		categoryId: diningId,
	});
	const kids = (): ForecastPlanTarget => ({
		kind: "category_group",
		groupId: kidsId,
	});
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
			budgetId,
			{ target, month, amount, applyToFuture: true },
			"owner",
		);
	}

	function rolloverOn(target: ForecastPlanTarget, startMonth: Month) {
		return rollover.setRollover(
			budgetId,
			{ target, enabled: true, startMonth },
			"editor",
			NEW_YEAR,
		);
	}

	const rowOf = (m: Month, name: string) =>
		planning.getMonth(budgetId, m).rows.find((row) => row.name === name);

	beforeEach(() => {
		db = createTestDb();
		planning = new ForecastPlanningService(db);
		rollover = new ForecastRolloverService(db);
		settings = new ForecastSettingsService(db);
		const userId = generateId();
		budgetId = generateId();
		checkingId = generateId();
		const livingId = generateId();
		kidsId = generateId();
		diningId = generateId();
		allowanceId = generateId();
		toysId = generateId();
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
				forecastLayout: "flex",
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
				{ id: livingId, budgetId, name: "Living", sortOrder: 0 },
				{
					id: kidsId,
					budgetId,
					name: "Kids",
					sortOrder: 1,
					budgetingScope: "by_group",
				},
			])
			.run();
		db.insert(schema.category)
			.values([
				{ id: diningId, groupId: livingId, name: "Dining", sortOrder: 0 },
				{ id: allowanceId, groupId: kidsId, name: "Allowance", sortOrder: 0 },
				{ id: toysId, groupId: kidsId, name: "Toys", sortOrder: 1 },
			])
			.run();
	});

	it("runs the worked example: the Flex Budget carries Flex Budget minus all Flex Actual, apart from each row's own Rollover", () => {
		planFrom(FLEX_BUDGET, "2026-11", 50000);
		planFrom(dining(), "2026-11", 30000);
		planFrom(kids(), "2026-11", 25000);
		spend(diningId, "2026-11-08", -35000);
		spend(allowanceId, "2026-11-10", -15000);
		spend(toysId, "2026-11-20", -5000);
		rolloverOn(dining(), "2026-11");
		rolloverOn(kids(), "2026-11");
		rolloverOn(FLEX_BUDGET, "2026-11");

		expect(rolloverView(rowOf("2026-11", "Flex Budget"))).toEqual({
			rolloverActive: true,
			rolloverCarry: 0,
			planned: 50000,
			actual: 55000,
			remaining: -5000,
		});
		expect(rolloverView(rowOf("2026-12", "Flex Budget"))).toEqual({
			rolloverActive: true,
			rolloverCarry: -5000,
			planned: 50000,
			actual: 0,
			remaining: 45000,
		});
		expect(planning.getMonth(budgetId, "2026-12").totals).toMatchObject({
			plannedExpenses: 50000,
			leftToBudget: -50000,
		});

		settings.setLayout(budgetId, { layout: "category" }, "owner", NEW_YEAR);

		expect(rolloverView(rowOf("2026-12", "Dining"))).toEqual({
			rolloverActive: true,
			rolloverCarry: -5000,
			planned: 30000,
			actual: 0,
			remaining: 25000,
		});
		expect(rolloverView(rowOf("2026-12", "Kids"))).toEqual({
			rolloverActive: true,
			rolloverCarry: 5000,
			planned: 25000,
			actual: 0,
			remaining: 30000,
		});
	});

	it("disables the Flex Budget's Rollover from January without changing November and December", () => {
		planFrom(FLEX_BUDGET, "2026-11", 50000);
		spend(diningId, "2026-11-08", -35000);
		spend(toysId, "2026-12-03", -60000);
		rolloverOn(FLEX_BUDGET, "2026-11");

		const disabled = rollover.setRollover(
			budgetId,
			{ target: FLEX_BUDGET, enabled: false, disabledFromMonth: "2027-01" },
			"owner",
			NEW_YEAR,
		);

		expect(disabled).toEqual({
			target: FLEX_BUDGET,
			settings: {
				enabled: false,
				startMonth: "2026-11",
				startBalance: 0,
				disabledFromMonth: "2027-01",
				earlierPeriods: [],
			},
		});
		expect(rowOf("2026-11", "Flex Budget")).toMatchObject({
			rolloverActive: true,
			remaining: 15000,
		});
		expect(rowOf("2026-12", "Flex Budget")).toMatchObject({
			rolloverActive: true,
			rolloverCarry: 15000,
			remaining: 5000,
		});
		expect(rowOf("2027-01", "Flex Budget")).toMatchObject({
			rolloverActive: false,
			rolloverCarry: 0,
			remaining: 50000,
		});
	});

	it("re-enables the Flex Budget's Rollover in March without changing November and December", () => {
		planFrom(FLEX_BUDGET, "2026-11", 50000);
		spend(diningId, "2026-11-08", -35000);
		spend(toysId, "2026-12-03", -60000);
		rolloverOn(FLEX_BUDGET, "2026-11");
		rollover.setRollover(
			budgetId,
			{ target: FLEX_BUDGET, enabled: false, disabledFromMonth: "2027-01" },
			"owner",
			NEW_YEAR,
		);

		rollover.setRollover(
			budgetId,
			{ target: FLEX_BUDGET, enabled: true, startMonth: "2027-03" },
			"owner",
			NEW_YEAR,
		);

		expect(rowOf("2026-12", "Flex Budget")).toMatchObject({
			rolloverActive: true,
			rolloverCarry: 15000,
			remaining: 5000,
		});
		expect(rowOf("2027-02", "Flex Budget")).toMatchObject({
			rolloverActive: false,
			rolloverCarry: 0,
		});
		expect(rowOf("2027-03", "Flex Budget")).toMatchObject({
			rolloverActive: true,
			rolloverCarry: 0,
			remaining: 50000,
		});
	});

	it("suspends the Categories' own Rollover while their group is By Group and restores it on switching back", () => {
		const setScope = (scope: "by_category" | "by_group") =>
			settings.setBudgetingScope(budgetId, { groupId: kidsId, scope }, "owner");
		planFrom({ kind: "category", categoryId: allowanceId }, "2026-11", 2000);
		planFrom(kids(), "2026-11", 25000);
		rollover.setRollover(
			budgetId,
			{
				target: { kind: "category", categoryId: allowanceId },
				enabled: true,
				startMonth: "2026-11",
				startBalance: -1000,
			},
			"owner",
			NEW_YEAR,
		);
		rolloverOn(kids(), "2026-12");
		settings.setLayout(budgetId, { layout: "category" }, "owner", NEW_YEAR);

		expect(rowOf("2026-12", "Kids")).toMatchObject({
			rolloverActive: true,
			rolloverCarry: 0,
			remaining: 25000,
		});
		expect(rowOf("2026-12", "Allowance")).toBeUndefined();

		setScope("by_category");
		const december = planning.getMonth(budgetId, "2026-12");
		expect(
			december.rows.map(({ name, rolloverActive, rolloverCarry }) => ({
				name,
				rolloverActive,
				rolloverCarry,
			})),
		).toEqual([
			{ name: "Dining", rolloverActive: false, rolloverCarry: 0 },
			{ name: "Allowance", rolloverActive: true, rolloverCarry: 1000 },
			{ name: "Toys", rolloverActive: false, rolloverCarry: 0 },
		]);

		setScope("by_group");
		expect(rowOf("2027-01", "Kids")).toMatchObject({
			rolloverActive: true,
			rolloverCarry: 25000,
		});
	});

	it("lists a hidden By Group group with only a Rollover balance in hiddenActiveCategories, outside Left to Budget", () => {
		db.update(schema.categoryGroup)
			.set({ isHidden: true })
			.where(eq(schema.categoryGroup.id, kidsId))
			.run();
		settings.setLayout(budgetId, { layout: "category" }, "owner", NEW_YEAR);
		rollover.setRollover(
			budgetId,
			{
				target: kids(),
				enabled: true,
				startMonth: "2026-11",
				startBalance: 2000,
			},
			"owner",
			NEW_YEAR,
		);

		const summary = planning.getMonth(budgetId, "2026-12");

		expect(summary.rows.map((row) => row.name)).toEqual(["Dining"]);
		expect(summary.hiddenActiveCategories).toEqual([
			expect.objectContaining({
				target: kids(),
				name: "Kids",
				planned: 0,
				actual: 0,
				rolloverActive: true,
				rolloverCarry: 2000,
				remaining: 2000,
			}),
		]);
		expect(summary.totals.leftToBudget).toBe(0);
	});

	it("gives a By Group group the Flex Bucket Rollover default until its Rollover is set explicitly", () => {
		const setBucket = (bucket: FlexBucket) =>
			settings.setFlexBucket(
				budgetId,
				{ target: { kind: "category_group", groupId: kidsId }, bucket },
				"owner",
				NEW_YEAR,
			);
		planFrom(kids(), "2027-01", 10000);

		setBucket("non_monthly");
		expect(rowOf("2027-02", "Kids")).toMatchObject({
			rolloverActive: true,
			rolloverCarry: 10000,
		});

		setBucket("fixed");
		expect(rowOf("2027-01", "Kids")?.rolloverActive).toBe(false);

		rolloverOn(kids(), "2027-01");
		setBucket("flex");
		setBucket("fixed");
		expect(rowOf("2027-02", "Kids")).toMatchObject({
			rolloverActive: true,
			rolloverCarry: 10000,
		});
	});
});

import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { Minor, Month } from "@/lib/contracts/common";
import type {
	ForecastCalendarRow,
	ForecastMonthRow,
	ForecastMonthSummary,
	ForecastPlanTarget,
	ForecastYearlyCalendar,
} from "@/lib/contracts/forecast";
import { generateId } from "@/lib/id";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { ForecastRolloverService } from "@/lib/services/forecast-rollover-settings";
import { ForecastSettingsService } from "@/lib/services/forecast-settings-service";
import { createTestDb } from "../test-utils";

// 2027-03-15 12:00 UTC is the morning of Mar 15 in Los Angeles.
const MARCH_15 = new Date("2027-03-15T19:00:00Z");

describe("Forecast Yearly Budget Calendar", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let planning: ForecastPlanningService;
	let rollover: ForecastRolloverService;
	let settings: ForecastSettingsService;
	let budgetId: string;
	let checkingId: string;
	let livingId: string;
	let salaryId: string;
	let diningId: string;
	let rentId: string;
	let giftsId: string;
	let kidsId: string;
	let schoolId: string;
	let toysId: string;

	const category = (categoryId: string) =>
		({ kind: "category", categoryId }) as const;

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

	function planFrom(
		target: ForecastPlanTarget,
		month: Month,
		amount: Minor,
	): void {
		planning.setPlanned(
			budgetId,
			{ target, month, amount, applyToFuture: true },
			"editor",
		);
	}

	const calendar = (year = 2027) =>
		planning.getYearlyCalendar(budgetId, year, MARCH_15);

	beforeEach(() => {
		db = createTestDb();
		planning = new ForecastPlanningService(db);
		rollover = new ForecastRolloverService(db);
		settings = new ForecastSettingsService(db);
		const userId = generateId();
		budgetId = generateId();
		checkingId = generateId();
		const incomeGroupId = generateId();
		livingId = generateId();
		salaryId = generateId();
		diningId = generateId();
		rentId = generateId();
		giftsId = generateId();
		kidsId = generateId();
		schoolId = generateId();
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
					id: livingId,
					budgetId,
					name: "Living",
					kind: "expense",
					sortOrder: 1,
				},
				{ id: kidsId, budgetId, name: "Kids", kind: "expense", sortOrder: 2 },
			])
			.run();
		db.insert(schema.category)
			.values([
				{ id: salaryId, groupId: incomeGroupId, name: "Salary", sortOrder: 0 },
				{ id: rentId, groupId: livingId, name: "Rent", sortOrder: 0 },
				{ id: diningId, groupId: livingId, name: "Dining", sortOrder: 1 },
				{
					id: giftsId,
					groupId: livingId,
					name: "Gifts",
					isHidden: true,
					sortOrder: 2,
				},
				{ id: schoolId, groupId: kidsId, name: "School", sortOrder: 0 },
				{ id: toysId, groupId: kidsId, name: "Toys", sortOrder: 1 },
			])
			.run();
	});

	/** Dining: $300 from 2026-06, Rollover from Dec 2026 ending +$50. */
	function seedWorkedExample(): void {
		planFrom(category(diningId), "2026-06", 30000);
		spend(diningId, "2026-12-10", -25000);
		spend(diningId, "2027-01-12", -28000);
		spend(diningId, "2027-02-12", -32000);
		rollover.setRollover(
			budgetId,
			{ target: category(diningId), enabled: true, startMonth: "2026-12" },
			"editor",
			MARCH_15,
		);
	}

	it("runs the worked example: Rollover carries in from the prior year and annual totals use Actual for past months", () => {
		seedWorkedExample();

		const result = calendar();
		const row = result.rows.find((r) => r.name === "Dining");

		expect(result.year).toBe(2027);
		expect(result.currentMonth).toBe("2027-03");
		expect(result.months.map((m) => m.month)).toEqual([
			"2027-01",
			"2027-02",
			"2027-03",
			"2027-04",
			"2027-05",
			"2027-06",
			"2027-07",
			"2027-08",
			"2027-09",
			"2027-10",
			"2027-11",
			"2027-12",
		]);
		expect(row?.months[0]).toEqual({
			month: "2027-01",
			planned: 30000,
			actual: 28000,
			rolloverActive: true,
			rolloverCarry: 5000,
			remaining: 7000,
		});
		expect(row?.months[1]).toEqual({
			month: "2027-02",
			planned: 30000,
			actual: 32000,
			rolloverActive: true,
			rolloverCarry: 7000,
			remaining: 5000,
		});
		expect(row?.months.map((cell) => cell?.planned)).toEqual(
			Array(12).fill(30000),
		);
		expect(row?.annualProjectedActual).toBe(360000);
		expect(row?.annualFullYearPlanned).toBe(360000);
	});

	it("takes the current month from the budget's timezone", () => {
		seedWorkedExample();
		// 05:00 UTC on Mar 1 is still Feb 28 in Los Angeles.
		const lateFeb = new Date("2027-03-01T05:00:00Z");

		const result = planning.getYearlyCalendar(budgetId, 2027, lateFeb);
		const row = result.rows.find((r) => r.name === "Dining");

		expect(result.currentMonth).toBe("2027-02");
		expect(row?.annualProjectedActual).toBe(28000 + 11 * 30000);
	});

	it("counts only Actual for a past year and only Planned for a future year", () => {
		seedWorkedExample();

		const dining = (year: number) =>
			calendar(year).rows.find((r) => r.name === "Dining");

		expect(dining(2026)).toMatchObject({
			annualProjectedActual: 25000,
			annualFullYearPlanned: 7 * 30000,
		});
		expect(dining(2028)).toMatchObject({
			annualProjectedActual: 12 * 30000,
			annualFullYearPlanned: 12 * 30000,
		});
	});

	/**
	 * Income, Rent (Fixed, one custom month), Dining (Flex, Rollover), hidden
	 * Gifts with Actual only in April and Planned only in June, Kids By Group (Non-Monthly, Rollover
	 * with a negative start), and uncategorized spending.
	 */
	function seedMixedYear(): void {
		const kids = { kind: "category_group", groupId: kidsId } as const;
		seedWorkedExample();
		planFrom(category(salaryId), "2026-06", 500000);
		planFrom(category(salaryId), "2027-07", 520000);
		planFrom(category(rentId), "2026-06", 150000);
		planning.setPlanned(
			budgetId,
			{ target: category(rentId), month: "2027-05", amount: 160000 },
			"editor",
		);
		planning.setPlanned(
			budgetId,
			{ target: category(giftsId), month: "2027-06", amount: 2000 },
			"editor",
		);
		settings.setBudgetingScope(
			budgetId,
			{ groupId: kidsId, scope: "by_group" },
			"editor",
		);
		planFrom(kids, "2026-11", 20000);
		rollover.setRollover(
			budgetId,
			{
				target: kids,
				enabled: true,
				startMonth: "2026-11",
				startBalance: -3000,
			},
			"editor",
			MARCH_15,
		);
		settings.setFlexBucket(
			budgetId,
			{ target: category(rentId), bucket: "fixed" },
			"editor",
		);
		settings.setFlexBucket(
			budgetId,
			{ target: kids, bucket: "non_monthly" },
			"editor",
		);
		spend(salaryId, "2027-01-01", 500000);
		spend(salaryId, "2027-02-01", 510000);
		spend(rentId, "2027-01-02", -150000);
		spend(schoolId, "2026-12-03", -25000);
		spend(toysId, "2027-02-14", -4000);
		spend(giftsId, "2027-04-20", -6000);
		db.insert(schema.transaction)
			.values({
				id: generateId(),
				accountId: checkingId,
				categoryId: null,
				date: "2027-02-05",
				amount: -1200,
			})
			.run();
	}

	/** Flex Layout with a $400 Flex Budget from Dec 2026, Rollover on. */
	function seedFlexBudget(): void {
		settings.setLayout(budgetId, { layout: "flex" }, "editor", MARCH_15);
		planFrom({ kind: "flex_budget" }, "2026-12", 40000);
		rollover.setRollover(
			budgetId,
			{ target: { kind: "flex_budget" }, enabled: true, startMonth: "2026-12" },
			"editor",
			MARCH_15,
		);
	}

	/** Month `index` of the calendar, in the month query's shape. */
	function calendarMonth(
		result: ForecastYearlyCalendar,
		index: number,
	): ForecastMonthSummary {
		const rowsAt = (rows: ForecastCalendarRow[]): ForecastMonthRow[] =>
			rows.flatMap((row) => {
				const cell = row.months[index];
				if (!cell) return [];
				return [
					{
						target: row.target,
						name: row.name,
						groupId: row.groupId,
						groupName: row.groupName,
						groupKind: row.groupKind,
						flexBucket: row.flexBucket,
						planned: cell.planned,
						actual: cell.actual,
						rolloverActive: cell.rolloverActive,
						rolloverCarry: cell.rolloverCarry,
						remaining: cell.remaining,
						...(cell.children && { children: cell.children }),
					},
				];
			});
		const { month, uncategorized, totals } = result.months[index];
		return {
			month,
			layout: result.layout,
			rows: rowsAt(result.rows),
			hiddenActiveCategories: rowsAt(result.hiddenActiveCategories),
			uncategorized,
			totals,
		};
	}

	function expectEveryMonthMatchesMonthQuery(
		result: ForecastYearlyCalendar,
	): void {
		expect(result.months).toHaveLength(12);
		result.months.forEach(({ month }, index) => {
			expect(calendarMonth(result, index)).toEqual(
				planning.getMonth(budgetId, month),
			);
		});
	}

	it("matches the month query for every month in Category Layout", () => {
		seedMixedYear();

		const result = calendar();

		expect(result.layout).toBe("category");
		expect(result.rows.map((row) => row.name)).toEqual([
			"Salary",
			"Rent",
			"Dining",
			"Kids",
		]);
		expectEveryMonthMatchesMonthQuery(result);
	});

	it("lists a hidden Category only in the months the month query does, counting Planned-only months", () => {
		seedMixedYear();

		const [gifts, ...others] = calendar().hiddenActiveCategories;

		expect(others).toEqual([]);
		expect(gifts.name).toBe("Gifts");
		expect(gifts.months.map((cell) => cell?.month ?? null)).toEqual([
			null,
			null,
			null,
			"2027-04",
			null,
			"2027-06",
			null,
			null,
			null,
			null,
			null,
			null,
		]);
		expect(gifts.months[3]).toMatchObject({
			planned: 0,
			actual: 6000,
			remaining: -6000,
		});
		expect(gifts.months[5]).toMatchObject({
			planned: 2000,
			actual: 0,
			remaining: 2000,
		});
		expect(gifts.annualFullYearPlanned).toBe(2000);
		expect(gifts.annualProjectedActual).toBe(2000);
	});

	it("matches the month query for every month in Flex Layout", () => {
		seedMixedYear();
		seedFlexBudget();

		const result = calendar();

		expect(result.layout).toBe("flex");
		expect(result.rows.map((row) => row.name)).toEqual([
			"Salary",
			"Rent",
			"Kids",
			"Flex Budget",
		]);
		expectEveryMonthMatchesMonthQuery(result);
	});
});

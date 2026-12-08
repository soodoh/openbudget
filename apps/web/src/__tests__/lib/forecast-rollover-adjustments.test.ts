import { asc } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { ForecastLayout, Minor, Month } from "@/lib/contracts/common";
import type { ForecastPlanTarget } from "@/lib/contracts/forecast";
import { generateId } from "@/lib/id";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { ForecastRolloverAdjustmentService } from "@/lib/services/forecast-rollover-adjustments";
import { ForecastRolloverService } from "@/lib/services/forecast-rollover-settings";
import { ForecastSettingsService } from "@/lib/services/forecast-settings-service";
import { createTestDb } from "../test-utils";

// 2026-12-15 20:00 UTC is mid-December in Los Angeles.
const DECEMBER = new Date("2026-12-15T20:00:00Z");

describe("Move Rollover and Reset Rollover", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let planning: ForecastPlanningService;
	let rollover: ForecastRolloverService;
	let adjustments: ForecastRolloverAdjustmentService;
	let settings: ForecastSettingsService;
	let budgetId: string;
	let checkingId: string;
	let expenseGroupId: string;
	let salaryId: string;
	let diningId: string;
	let travelId: string;
	let dining: ForecastPlanTarget;
	let travel: ForecastPlanTarget;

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

	function enableRollover(target: ForecastPlanTarget, startMonth: Month) {
		rollover.setRollover(
			budgetId,
			{ target, enabled: true, startMonth },
			"owner",
			DECEMBER,
		);
	}

	const month = (m: Month) => planning.getMonth(budgetId, m);
	/** Every ledger transaction, so a test can show an adjustment adds none. */
	const ledgerRows = () =>
		db
			.select()
			.from(schema.transaction)
			.orderBy(asc(schema.transaction.id))
			.all();
	const rowOf = (m: Month, name: string) => {
		const row = month(m).rows.find((r) => r.name === name);
		if (!row) throw new Error(`Expected a ${name} row in ${m}`);
		const { rolloverActive, rolloverCarry, planned, actual, remaining } = row;
		return { rolloverActive, rolloverCarry, planned, actual, remaining };
	};

	beforeEach(() => {
		db = createTestDb();
		planning = new ForecastPlanningService(db);
		rollover = new ForecastRolloverService(db);
		adjustments = new ForecastRolloverAdjustmentService(db);
		settings = new ForecastSettingsService(db);
		const userId = generateId();
		budgetId = generateId();
		checkingId = generateId();
		const incomeGroupId = generateId();
		expenseGroupId = generateId();
		salaryId = generateId();
		diningId = generateId();
		travelId = generateId();
		dining = { kind: "category", categoryId: diningId };
		travel = { kind: "category", categoryId: travelId };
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
				{
					id: travelId,
					groupId: expenseGroupId,
					name: "Travel",
					sortOrder: 1,
					flexBucket: "non_monthly",
				},
			])
			.run();
		// Dec 2026: Dining Remaining +$80, Travel Remaining +$200.
		planFrom({ kind: "category", categoryId: salaryId }, "2026-12", 500000);
		planFrom(dining, "2026-12", 30000);
		planFrom(travel, "2026-12", 20000);
		spend(diningId, "2026-12-05", -22000);
		enableRollover(dining, "2026-12");
		enableRollover(travel, "2026-12");
	});

	it("runs the worked example: a Move changes Remaining and later carries only, and a later disable keeps December", () => {
		const before = month("2026-12");
		const ledgerBefore = ledgerRows();
		expect(ledgerBefore).toHaveLength(1);
		expect(rowOf("2026-12", "Dining").remaining).toBe(8000);
		expect(rowOf("2026-12", "Travel").remaining).toBe(20000);

		const moved = adjustments.moveRollover(
			budgetId,
			{ from: dining, to: travel, month: "2026-12", amount: 5000 },
			"editor",
		);

		expect(moved).toEqual({
			from: dining,
			to: travel,
			month: "2026-12",
			amount: 5000,
		});
		expect(rowOf("2026-12", "Dining")).toEqual({
			rolloverActive: true,
			rolloverCarry: 0,
			planned: 30000,
			actual: 22000,
			remaining: 3000,
		});
		expect(rowOf("2026-12", "Travel")).toEqual({
			rolloverActive: true,
			rolloverCarry: 0,
			planned: 20000,
			actual: 0,
			remaining: 25000,
		});
		expect(rowOf("2027-01", "Dining").rolloverCarry).toBe(3000);
		expect(rowOf("2027-01", "Travel").rolloverCarry).toBe(25000);
		const after = month("2026-12");
		expect(after.totals).toEqual(before.totals);
		expect(after.uncategorized).toEqual(before.uncategorized);
		expect(ledgerRows()).toEqual(ledgerBefore);

		rollover.setRollover(
			budgetId,
			{ target: travel, enabled: false, disabledFromMonth: "2027-01" },
			"owner",
			DECEMBER,
		);

		expect(rowOf("2026-12", "Travel").remaining).toBe(25000);
		expect(rowOf("2027-01", "Travel")).toMatchObject({
			rolloverActive: false,
			rolloverCarry: 0,
		});
	});

	it("rejects a Move involving a target without active Rollover and changes neither target", () => {
		const giftsId = generateId();
		const gifts: ForecastPlanTarget = { kind: "category", categoryId: giftsId };
		db.insert(schema.category)
			.values({
				id: giftsId,
				groupId: expenseGroupId,
				name: "Gifts",
				sortOrder: 2,
			})
			.run();
		planFrom(gifts, "2026-12", 10000);
		const before = ["2026-11", "2026-12", "2027-01"].map(month);
		const move =
			(input: {
				from: ForecastPlanTarget;
				to: ForecastPlanTarget;
				month: Month;
			}) =>
			() =>
				adjustments.moveRollover(budgetId, { ...input, amount: 5000 }, "owner");

		// Into a Category whose Rollover is off.
		expect(move({ from: dining, to: gifts, month: "2026-12" })).toThrow(
			expect.objectContaining({ status: 422 }),
		);
		// Out of a Category whose Rollover is off.
		expect(move({ from: gifts, to: travel, month: "2026-12" })).toThrow(
			expect.objectContaining({ status: 422 }),
		);
		// Before both targets' Rollover starts.
		expect(move({ from: dining, to: travel, month: "2026-11" })).toThrow(
			expect.objectContaining({ status: 422 }),
		);

		expect(["2026-11", "2026-12", "2027-01"].map(month)).toEqual(before);
	});

	it("runs the worked example: a Reset sets the prior Rollover from its month regardless of the month before, and a new Reset replaces it", () => {
		spend(diningId, "2027-01-10", -45000);
		expect(rowOf("2027-01", "Dining").remaining).toBe(-7000);
		const totalsBefore = month("2027-02").totals;
		const ledgerBefore = ledgerRows();
		expect(ledgerBefore).toHaveLength(2);

		const reset = adjustments.resetRollover(
			budgetId,
			{ target: dining, month: "2027-02", balance: 0 },
			"editor",
		);

		expect(reset).toEqual({ target: dining, month: "2027-02", balance: 0 });
		expect(rowOf("2027-01", "Dining").remaining).toBe(-7000);
		expect(rowOf("2027-02", "Dining")).toEqual({
			rolloverActive: true,
			rolloverCarry: 0,
			planned: 30000,
			actual: 0,
			remaining: 30000,
		});
		expect(rowOf("2027-03", "Dining").rolloverCarry).toBe(30000);

		adjustments.resetRollover(
			budgetId,
			{ target: dining, month: "2027-02", balance: -2000 },
			"editor",
		);

		expect(rowOf("2027-02", "Dining")).toMatchObject({
			rolloverCarry: -2000,
			remaining: 28000,
		});
		expect(rowOf("2027-03", "Dining").rolloverCarry).toBe(28000);
		expect(month("2027-02").totals).toEqual(totalsBefore);
		expect(ledgerRows()).toEqual(ledgerBefore);
	});

	it("moves between the Flex Budget and a By Group group in Flex Layout, accumulating Moves, and rejects a target that is not a row of the layout", () => {
		const tripsId = generateId();
		const trips: ForecastPlanTarget = {
			kind: "category_group",
			groupId: tripsId,
		};
		const flexBudget: ForecastPlanTarget = { kind: "flex_budget" };
		db.insert(schema.categoryGroup)
			.values({
				id: tripsId,
				budgetId,
				name: "Trips",
				kind: "expense",
				sortOrder: 2,
				budgetingScope: "by_group",
				flexBucket: "non_monthly",
			})
			.run();
		db.insert(schema.category)
			.values({ id: generateId(), groupId: tripsId, name: "Flights" })
			.run();
		db.update(schema.budget)
			.set({ forecastLayout: "flex", flexLayoutInitialized: true })
			.run();
		planFrom(flexBudget, "2026-12", 50000);
		planFrom(trips, "2026-12", 10000);
		enableRollover(flexBudget, "2026-12");
		enableRollover(trips, "2026-12");
		expect(rowOf("2026-12", "Flex Budget").remaining).toBe(28000);
		expect(rowOf("2026-12", "Trips").remaining).toBe(10000);

		for (const amount of [3000, 2000]) {
			adjustments.moveRollover(
				budgetId,
				{ from: flexBudget, to: trips, month: "2026-12", amount },
				"owner",
			);
		}

		expect(rowOf("2026-12", "Flex Budget").remaining).toBe(23000);
		expect(rowOf("2026-12", "Trips").remaining).toBe(15000);
		expect(rowOf("2027-01", "Flex Budget").rolloverCarry).toBe(23000);
		expect(rowOf("2027-01", "Trips").rolloverCarry).toBe(15000);
		// Dining's own Rollover is on, but in Flex Layout it is part of the
		// Flex Budget rather than a row.
		expect(() =>
			adjustments.moveRollover(
				budgetId,
				{ from: trips, to: dining, month: "2026-12", amount: 1000 },
				"owner",
			),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(rowOf("2026-12", "Trips").remaining).toBe(15000);
	});

	it("applies a Move's two legs together or not at all after layout, Budgeting Scope, and Rollover changes", () => {
		const tripsId = generateId();
		const trips: ForecastPlanTarget = {
			kind: "category_group",
			groupId: tripsId,
		};
		db.insert(schema.categoryGroup)
			.values({
				id: tripsId,
				budgetId,
				name: "Trips",
				kind: "expense",
				sortOrder: 2,
				budgetingScope: "by_group",
				flexBucket: "non_monthly",
			})
			.run();
		db.insert(schema.category)
			.values({ id: generateId(), groupId: tripsId, name: "Flights" })
			.run();
		planFrom(trips, "2026-12", 10000);
		enableRollover(trips, "2026-12");
		adjustments.moveRollover(
			budgetId,
			{ from: dining, to: travel, month: "2026-12", amount: 5000 },
			"owner",
		);
		adjustments.moveRollover(
			budgetId,
			{ from: trips, to: dining, month: "2026-12", amount: 1000 },
			"owner",
		);
		const remainingIn = (m: Month) =>
			Object.fromEntries(
				month(m)
					.rows.filter((row) => row.rolloverActive)
					.map((row) => [row.name, row.remaining]),
			);
		const setLayout = (layout: ForecastLayout) =>
			settings.setLayout(budgetId, { layout }, "owner", DECEMBER);

		expect(remainingIn("2026-12")).toEqual({
			Dining: 4000,
			Travel: 25000,
			Trips: 9000,
		});

		// Flex Layout: Dining is part of the Flex Budget, so neither Move applies.
		setLayout("flex");
		expect(remainingIn("2026-12")).toEqual({ Travel: 20000, Trips: 10000 });
		expect(rowOf("2027-01", "Travel").rolloverCarry).toBe(20000);

		setLayout("category");
		expect(remainingIn("2026-12")).toEqual({
			Dining: 4000,
			Travel: 25000,
			Trips: 9000,
		});

		// By Category: Trips is no longer a row, so only Dining → Travel applies.
		settings.setBudgetingScope(
			budgetId,
			{ groupId: tripsId, scope: "by_category" },
			"owner",
		);
		expect(remainingIn("2026-12")).toEqual({ Dining: 3000, Travel: 25000 });

		// Dining's Rollover off from December: Dining → Travel stops applying.
		rollover.setRollover(
			budgetId,
			{ target: dining, enabled: false, disabledFromMonth: "2026-12" },
			"owner",
			DECEMBER,
		);
		expect(remainingIn("2026-12")).toEqual({ Travel: 20000 });
		expect(rowOf("2027-01", "Travel").rolloverCarry).toBe(20000);
	});

	it("rejects a Reset in a month without active Rollover and changes nothing", () => {
		rollover.setRollover(
			budgetId,
			{ target: dining, enabled: false, disabledFromMonth: "2027-02" },
			"owner",
			DECEMBER,
		);
		const before = month("2027-02");

		expect(() =>
			adjustments.resetRollover(
				budgetId,
				{ target: dining, month: "2027-02", balance: 0 },
				"owner",
			),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(month("2027-02")).toEqual(before);
	});
});

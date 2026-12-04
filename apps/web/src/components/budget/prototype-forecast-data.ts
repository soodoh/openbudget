/**
 * THROWAWAY PROTOTYPE DATA & PLANNING ENGINE — do not merge to main.
 * Pure in-memory state for Forecast Mode (Category Layout, Flex Layout,
 * Group-Level Budgeting, Signed Rollover, Apply to Future Months, Yearly Calendar).
 */
import { useCallback, useMemo, useState } from "react";

export const MONTHS_2026 = [
	"2026-01",
	"2026-02",
	"2026-03",
	"2026-04",
	"2026-05",
	"2026-06",
	"2026-07",
	"2026-08",
	"2026-09",
	"2026-10",
	"2026-11",
	"2026-12",
] as const;

export type MonthKey = (typeof MONTHS_2026)[number];

export const CURRENT_MONTH: MonthKey = "2026-05";
export const CURRENT_DAY_OF_MONTH = 18;
export const DAYS_IN_CURRENT_MONTH = 31;
export const PACING_RATIO = CURRENT_DAY_OF_MONTH / DAYS_IN_CURRENT_MONTH; // ~0.581

export type ForecastLayout = "flex" | "category";
export type CalendarHorizon = "monthly" | "yearly";
export type FlexBucket = "fixed" | "non_monthly" | "flex";
export type GroupBudgetingMode = "by_category" | "by_group";
export type QuickFillStrategy =
	| "last_month_planned"
	| "last_month_actual"
	| "three_month_avg_actual"
	| "scheduled";

export interface RolloverConfig {
	enabledFromMonth: MonthKey | null;
	disabledFromMonth: MonthKey | null;
	startingBalance: number; // minor units, signed
	adjustments: Partial<Record<MonthKey, number>>; // Move Rollover / Reset Rollover
}

export interface ForecastCategory {
	id: string;
	groupId: string;
	name: string;
	kind: "income" | "expense";
	flexBucket: FlexBucket;
	isHidden?: boolean;
	scheduledAmount: number; // recurring scheduled total per month
	plannedByMonth: Record<MonthKey, number>;
	actualByMonth: Record<MonthKey, number>;
	rollover: RolloverConfig;
	recentTransactions: Array<{
		id: string;
		date: string;
		payee: string;
		amount: number; // positive = magnitude of spending or income
	}>;
}

export interface ForecastCategoryGroup {
	id: string;
	name: string;
	kind: "income" | "expense";
	budgetingMode: GroupBudgetingMode;
	// Atomic group-level settings used when budgetingMode === "by_group"
	groupFlexBucket: FlexBucket;
	groupPlannedByMonth: Record<MonthKey, number>;
	groupRollover: RolloverConfig;
}

export interface ForecastGoal {
	id: string;
	name: string;
	type: "save_up" | "pay_down";
	plannedByMonth: Record<MonthKey, number>;
	actualContributionByMonth: Record<MonthKey, number>;
	fundedAmount: number;
	targetAmount: number;
}

export interface ForecastFlexBudget {
	plannedByMonth: Record<MonthKey, number>;
	rollover: RolloverConfig;
}

export interface ForecastState {
	currency: string;
	layout: ForecastLayout;
	horizon: CalendarHorizon;
	selectedMonth: MonthKey;
	hideAmounts: boolean;
	groups: ForecastCategoryGroup[];
	categories: ForecastCategory[];
	flexBudget: ForecastFlexBudget;
	goals: ForecastGoal[];
	uncategorizedOutflowByMonth: Record<MonthKey, number>;
	uncategorizedInflowByMonth: Record<MonthKey, number>;
	lastActionNote: string | null;
}

export interface ComputedMonthCell {
	month: MonthKey;
	planned: number;
	actual: number;
	priorRollover: number;
	rolloverActive: boolean;
	remaining: number; // For expense: priorRollover + planned - actual; for income: actual - planned
	endCarry: number;
}

export interface ComputedSummary {
	expectedIncome: number;
	actualIncome: number;
	plannedExpenses: number;
	actualExpenses: number;
	plannedGoals: number;
	actualGoals: number;
	leftToBudget: number;
	actualCashFlow: number;
	uncategorizedOutflow: number;
	uncategorizedInflow: number;
	buckets: Record<
		FlexBucket,
		{
			planned: number;
			actual: number;
			priorRollover: number;
			remaining: number;
		}
	>;
}

export const FLEX_BUCKET_LABELS: Record<FlexBucket, string> = {
	fixed: "Fixed",
	non_monthly: "Non-Monthly",
	flex: "Flex",
};

export const MONTH_SHORT_LABELS: Record<MonthKey, string> = {
	"2026-01": "Jan",
	"2026-02": "Feb",
	"2026-03": "Mar",
	"2026-04": "Apr",
	"2026-05": "May",
	"2026-06": "Jun",
	"2026-07": "Jul",
	"2026-08": "Aug",
	"2026-09": "Sep",
	"2026-10": "Oct",
	"2026-11": "Nov",
	"2026-12": "Dec",
};

export const MONTH_LONG_LABELS: Record<MonthKey, string> = {
	"2026-01": "January 2026",
	"2026-02": "February 2026",
	"2026-03": "March 2026",
	"2026-04": "April 2026",
	"2026-05": "May 2026",
	"2026-06": "June 2026",
	"2026-07": "July 2026",
	"2026-08": "August 2026",
	"2026-09": "September 2026",
	"2026-10": "October 2026",
	"2026-11": "November 2026",
	"2026-12": "December 2026",
};

function usd(dollars: number): number {
	return Math.round(dollars * 100);
}

function flatMonths(
	dollars: number,
	overrides: Partial<Record<MonthKey, number>> = {},
): Record<MonthKey, number> {
	const base = usd(dollars);
	const result = {} as Record<MonthKey, number>;
	for (const month of MONTHS_2026) {
		result[month] = overrides[month] !== undefined ? usd(overrides[month]) : base;
	}
	return result;
}

function actuals(
	values: Partial<Record<MonthKey, number>>,
): Record<MonthKey, number> {
	const result = {} as Record<MonthKey, number>;
	for (const month of MONTHS_2026) {
		result[month] = values[month] !== undefined ? usd(values[month]) : 0;
	}
	return result;
}

function offRollover(): RolloverConfig {
	return {
		enabledFromMonth: null,
		disabledFromMonth: null,
		startingBalance: 0,
		adjustments: {},
	};
}

function onRollover(
	startingBalanceDollars: number,
	enabledFromMonth: MonthKey = "2026-01",
): RolloverConfig {
	return {
		enabledFromMonth,
		disabledFromMonth: null,
		startingBalance: usd(startingBalanceDollars),
		adjustments: {},
	};
}

export function createInitialForecastState(): ForecastState {
	const groups: ForecastCategoryGroup[] = [
		{
			id: "grp-income",
			name: "Income",
			kind: "income",
			budgetingMode: "by_category",
			groupFlexBucket: "fixed",
			groupPlannedByMonth: flatMonths(0),
			groupRollover: offRollover(),
		},
		{
			id: "grp-bills",
			name: "Bills & Housing",
			kind: "expense",
			budgetingMode: "by_category",
			groupFlexBucket: "fixed",
			groupPlannedByMonth: flatMonths(2580),
			groupRollover: offRollover(),
		},
		{
			id: "grp-subs",
			name: "Subscriptions & Software",
			kind: "expense",
			budgetingMode: "by_group",
			groupFlexBucket: "fixed",
			groupPlannedByMonth: flatMonths(140, { "2026-11": 165 }),
			groupRollover: offRollover(),
		},
		{
			id: "grp-everyday",
			name: "Everyday Spending",
			kind: "expense",
			budgetingMode: "by_category",
			groupFlexBucket: "flex",
			groupPlannedByMonth: flatMonths(1400),
			groupRollover: offRollover(),
		},
		{
			id: "grp-nonmonthly",
			name: "Non-Monthly & Sinking Funds",
			kind: "expense",
			budgetingMode: "by_category",
			groupFlexBucket: "non_monthly",
			groupPlannedByMonth: flatMonths(580),
			groupRollover: onRollover(800),
		},
	];

	const categories: ForecastCategory[] = [
		// Income
		{
			id: "cat-paycheck",
			groupId: "grp-income",
			name: "Paycheck",
			kind: "income",
			flexBucket: "fixed",
			scheduledAmount: usd(6400),
			plannedByMonth: flatMonths(6400, { "2026-12": 6800 }),
			actualByMonth: actuals({
				"2026-01": 6400,
				"2026-02": 6400,
				"2026-03": 6400,
				"2026-04": 6400,
				"2026-05": 3200,
			}),
			rollover: offRollover(),
			recentTransactions: [
				{ id: "t1", date: "May 15", payee: "Acme Corp Payroll", amount: usd(3200) },
			],
		},
		{
			id: "cat-interest",
			groupId: "grp-income",
			name: "Interest & Dividends",
			kind: "income",
			flexBucket: "fixed",
			scheduledAmount: usd(120),
			plannedByMonth: flatMonths(120),
			actualByMonth: actuals({
				"2026-01": 118,
				"2026-02": 124,
				"2026-03": 131,
				"2026-04": 128,
				"2026-05": 135,
			}),
			rollover: offRollover(),
			recentTransactions: [
				{ id: "t2", date: "May 02", payee: "Ally HYSA Interest", amount: usd(135) },
			],
		},
		{
			id: "cat-consulting",
			groupId: "grp-income",
			name: "Side Consulting",
			kind: "income",
			flexBucket: "flex",
			scheduledAmount: 0,
			plannedByMonth: flatMonths(400, { "2026-07": 600 }),
			actualByMonth: actuals({
				"2026-01": 350,
				"2026-02": 500,
				"2026-03": 200,
				"2026-04": 450,
				"2026-05": 0,
			}),
			rollover: offRollover(),
			recentTransactions: [],
		},

		// Bills & Housing (Fixed)
		{
			id: "cat-rent",
			groupId: "grp-bills",
			name: "Rent / Mortgage",
			kind: "expense",
			flexBucket: "fixed",
			scheduledAmount: usd(2100),
			plannedByMonth: flatMonths(2100),
			actualByMonth: actuals({
				"2026-01": 2100,
				"2026-02": 2100,
				"2026-03": 2100,
				"2026-04": 2100,
				"2026-05": 2100,
			}),
			rollover: offRollover(),
			recentTransactions: [
				{ id: "t3", date: "May 01", payee: "Oakwood Properties", amount: usd(2100) },
			],
		},
		{
			id: "cat-utilities",
			groupId: "grp-bills",
			name: "Utilities & Internet",
			kind: "expense",
			flexBucket: "fixed",
			scheduledAmount: usd(285),
			plannedByMonth: flatMonths(285, { "2026-07": 340, "2026-08": 355 }),
			actualByMonth: actuals({
				"2026-01": 312,
				"2026-02": 298,
				"2026-03": 274,
				"2026-04": 265,
				"2026-05": 210,
			}),
			rollover: offRollover(),
			recentTransactions: [
				{ id: "t4", date: "May 08", payee: "City Electric", amount: usd(135) },
				{ id: "t5", date: "May 11", payee: "Sonic Fiber", amount: usd(75) },
			],
		},
		{
			id: "cat-insurance",
			groupId: "grp-bills",
			name: "Phone & Insurance",
			kind: "expense",
			flexBucket: "fixed",
			scheduledAmount: usd(195),
			plannedByMonth: flatMonths(195),
			actualByMonth: actuals({
				"2026-01": 195,
				"2026-02": 195,
				"2026-03": 195,
				"2026-04": 195,
				"2026-05": 195,
			}),
			rollover: offRollover(),
			recentTransactions: [
				{ id: "t6", date: "May 04", payee: "Geico Auto", amount: usd(130) },
				{ id: "t7", date: "May 10", payee: "Mint Mobile", amount: usd(65) },
			],
		},

		// Subscriptions & Software (By Group by default; children keep individual plans for lossless toggle!)
		{
			id: "cat-streaming",
			groupId: "grp-subs",
			name: "Streaming",
			kind: "expense",
			flexBucket: "fixed",
			scheduledAmount: usd(55),
			plannedByMonth: flatMonths(55),
			actualByMonth: actuals({
				"2026-01": 55,
				"2026-02": 55,
				"2026-03": 58,
				"2026-04": 58,
				"2026-05": 58,
			}),
			rollover: offRollover(),
			recentTransactions: [
				{ id: "t8", date: "May 05", payee: "Netflix & Criterion", amount: usd(58) },
			],
		},
		{
			id: "cat-cloud",
			groupId: "grp-subs",
			name: "Cloud & Domains",
			kind: "expense",
			flexBucket: "fixed",
			scheduledAmount: usd(45),
			plannedByMonth: flatMonths(45),
			actualByMonth: actuals({
				"2026-01": 42,
				"2026-02": 42,
				"2026-03": 45,
				"2026-04": 48,
				"2026-05": 38,
			}),
			rollover: offRollover(),
			recentTransactions: [
				{ id: "t9", date: "May 09", payee: "iCloud+ & Hetzner", amount: usd(38) },
			],
		},
		{
			id: "cat-music",
			groupId: "grp-subs",
			name: "News & Music",
			kind: "expense",
			flexBucket: "flex",
			scheduledAmount: usd(35),
			plannedByMonth: flatMonths(35),
			actualByMonth: actuals({
				"2026-01": 32,
				"2026-02": 32,
				"2026-03": 32,
				"2026-04": 22,
				"2026-05": 22,
			}),
			rollover: offRollover(),
			recentTransactions: [
				{ id: "t10", date: "May 14", payee: "Spotify Family", amount: usd(22) },
			],
		},

		// Everyday Spending (Flex)
		{
			id: "cat-groceries",
			groupId: "grp-everyday",
			name: "Groceries",
			kind: "expense",
			flexBucket: "flex",
			scheduledAmount: 0,
			plannedByMonth: flatMonths(650, { "2026-11": 780, "2026-12": 800 }),
			actualByMonth: actuals({
				"2026-01": 618,
				"2026-02": 642,
				"2026-03": 689,
				"2026-04": 635,
				"2026-05": 412,
			}),
			rollover: offRollover(),
			recentTransactions: [
				{ id: "t11", date: "May 16", payee: "Trader Joe's", amount: usd(142) },
				{ id: "t12", date: "May 11", payee: "Costco", amount: usd(186) },
				{ id: "t13", date: "May 04", payee: "Whole Foods", amount: usd(84) },
			],
		},
		{
			id: "cat-dining",
			groupId: "grp-everyday",
			name: "Dining & Coffee",
			kind: "expense",
			flexBucket: "flex",
			scheduledAmount: 0,
			plannedByMonth: flatMonths(320),
			actualByMonth: actuals({
				"2026-01": 295,
				"2026-02": 348,
				"2026-03": 310,
				"2026-04": 334,
				"2026-05": 268,
			}),
			rollover: offRollover(),
			recentTransactions: [
				{ id: "t14", date: "May 17", payee: "Ramen Nagi", amount: usd(64) },
				{ id: "t15", date: "May 13", payee: "Blue Bottle", amount: usd(24) },
			],
		},
		{
			id: "cat-shopping",
			groupId: "grp-everyday",
			name: "Shopping & Household",
			kind: "expense",
			flexBucket: "flex",
			scheduledAmount: 0,
			plannedByMonth: flatMonths(250, { "2026-12": 450 }),
			actualByMonth: actuals({
				"2026-01": 210,
				"2026-02": 275,
				"2026-03": 240,
				"2026-04": 290,
				"2026-05": 195,
			}),
			rollover: offRollover(),
			recentTransactions: [
				{ id: "t16", date: "May 12", payee: "Target", amount: usd(118) },
				{ id: "t17", date: "May 06", payee: "Ace Hardware", amount: usd(77) },
			],
		},
		{
			id: "cat-transit",
			groupId: "grp-everyday",
			name: "Transit & Gas",
			kind: "expense",
			flexBucket: "flex",
			scheduledAmount: 0,
			plannedByMonth: flatMonths(180),
			actualByMonth: actuals({
				"2026-01": 165,
				"2026-02": 152,
				"2026-03": 190,
				"2026-04": 174,
				"2026-05": 104,
			}),
			rollover: offRollover(),
			recentTransactions: [
				{ id: "t18", date: "May 15", payee: "Shell Station", amount: usd(58) },
				{ id: "t19", date: "May 07", payee: "Metro Pass", amount: usd(46) },
			],
		},
		{
			id: "cat-gifts",
			groupId: "grp-everyday",
			name: "Gifts & Donations",
			kind: "expense",
			flexBucket: "flex",
			scheduledAmount: 0,
			// Intentionally $0 Planned in May with $45 Actual to validate zero-planned visibility!
			plannedByMonth: flatMonths(0, { "2026-12": 300 }),
			actualByMonth: actuals({
				"2026-01": 0,
				"2026-02": 35,
				"2026-03": 0,
				"2026-04": 25,
				"2026-05": 45,
			}),
			rollover: offRollover(),
			recentTransactions: [
				{ id: "t20", date: "May 10", payee: "Local Flower Shop", amount: usd(45) },
			],
		},

		// Non-Monthly & Sinking Funds (Rollover ON by default)
		{
			id: "cat-auto",
			groupId: "grp-nonmonthly",
			name: "Auto Maintenance",
			kind: "expense",
			flexBucket: "non_monthly",
			scheduledAmount: 0,
			plannedByMonth: flatMonths(150),
			actualByMonth: actuals({
				"2026-01": 0,
				"2026-02": 140,
				"2026-03": 0,
				"2026-04": 220,
				"2026-05": 85,
			}),
			// Starting 2026-01 with $100 -> after Jan-Apr (+600 - 360) => +$340 prior carry in May!
			rollover: onRollover(100),
			recentTransactions: [
				{ id: "t21", date: "May 09", payee: "Quick Oil & Tire", amount: usd(85) },
			],
		},
		{
			id: "cat-vacation",
			groupId: "grp-nonmonthly",
			name: "Vacation & Travel",
			kind: "expense",
			flexBucket: "non_monthly",
			scheduledAmount: 0,
			plannedByMonth: flatMonths(250, { "2026-07": 400, "2026-12": 350 }),
			actualByMonth: actuals({
				"2026-01": 0,
				"2026-02": 380,
				"2026-03": 0,
				"2026-04": 250,
				"2026-05": 0,
			}),
			// Starting $250 -> Jan-Apr (+1000 - 630) => +$620 prior carry in May!
			rollover: onRollover(250),
			recentTransactions: [],
		},
		{
			id: "cat-medical",
			groupId: "grp-nonmonthly",
			name: "Medical & Dental",
			kind: "expense",
			flexBucket: "non_monthly",
			scheduledAmount: 0,
			plannedByMonth: flatMonths(120),
			actualByMonth: actuals({
				"2026-01": 45,
				"2026-02": 0,
				"2026-03": 320,
				"2026-04": 180,
				"2026-05": 90,
			}),
			// Starting $0 -> Jan-Apr (+480 - 545) => -$65 NEGATIVE prior carry in May!
			rollover: onRollover(0),
			recentTransactions: [
				{ id: "t22", date: "May 14", payee: "Bright Smile Dental", amount: usd(90) },
			],
		},
		{
			id: "cat-annual-subs",
			groupId: "grp-nonmonthly",
			name: "Annual Memberships",
			kind: "expense",
			flexBucket: "non_monthly",
			scheduledAmount: usd(60),
			plannedByMonth: flatMonths(60),
			actualByMonth: actuals({
				"2026-01": 145,
				"2026-02": 0,
				"2026-03": 0,
				"2026-04": 0,
				"2026-05": 120,
			}),
			// Starting $0 -> Jan-Apr (+240 - 145) => +$95 prior carry in May!
			rollover: onRollover(0),
			recentTransactions: [
				{ id: "t23", date: "May 03", payee: "Costco Executive Renewal", amount: usd(120) },
			],
		},

		// Hidden categories with non-zero activity / rollover (collapsible footer)
		{
			id: "cat-hidden-gym",
			groupId: "grp-bills",
			name: "Legacy Gym Pass",
			kind: "expense",
			flexBucket: "fixed",
			isHidden: true,
			scheduledAmount: 0,
			plannedByMonth: flatMonths(0),
			actualByMonth: actuals({
				"2026-01": 39,
				"2026-02": 39,
				"2026-03": 39,
				"2026-04": 39,
				"2026-05": 39,
			}),
			rollover: offRollover(),
			recentTransactions: [
				{ id: "t24", date: "May 02", payee: "Old City Fitness", amount: usd(39) },
			],
		},
		{
			id: "cat-hidden-pet",
			groupId: "grp-nonmonthly",
			name: "Old Pet Emergency Fund",
			kind: "expense",
			flexBucket: "non_monthly",
			isHidden: true,
			scheduledAmount: 0,
			plannedByMonth: flatMonths(0),
			actualByMonth: actuals({}),
			rollover: onRollover(120),
			recentTransactions: [],
		},
	];

	const goals: ForecastGoal[] = [
		{
			id: "goal-emergency",
			name: "Emergency Fund",
			type: "save_up",
			plannedByMonth: flatMonths(500),
			actualContributionByMonth: actuals({
				"2026-01": 500,
				"2026-02": 500,
				"2026-03": 500,
				"2026-04": 500,
				"2026-05": 500,
			}),
			fundedAmount: usd(11500),
			targetAmount: usd(15000),
		},
		{
			id: "goal-loan",
			name: "Student Loan Payoff",
			type: "pay_down",
			plannedByMonth: flatMonths(250),
			actualContributionByMonth: actuals({
				"2026-01": 250,
				"2026-02": 250,
				"2026-03": 250,
				"2026-04": 250,
				"2026-05": 0,
			}),
			fundedAmount: usd(4200),
			targetAmount: usd(9800),
		},
	];

	return {
		currency: "USD",
		layout: "flex",
		horizon: "monthly",
		selectedMonth: CURRENT_MONTH,
		hideAmounts: false,
		groups,
		categories,
		flexBudget: {
			// Independently stored from individual Flex-category Planned ($1,400 sum)
			plannedByMonth: flatMonths(1450, { "2026-11": 1600, "2026-12": 1800 }),
			rollover: offRollover(),
		},
		goals,
		uncategorizedOutflowByMonth: actuals({
			"2026-05": 84.5,
		}),
		uncategorizedInflowByMonth: actuals({}),
		lastActionNote: null,
	};
}

export function isRolloverActiveInMonth(
	config: RolloverConfig,
	month: MonthKey,
): boolean {
	if (!config.enabledFromMonth) return false;
	if (month < config.enabledFromMonth) return false;
	if (config.disabledFromMonth && month >= config.disabledFromMonth) {
		return false;
	}
	return true;
}

export function computeMonthlySeries(
	plannedByMonth: Record<MonthKey, number>,
	actualByMonth: Record<MonthKey, number>,
	rollover: RolloverConfig,
	kind: "income" | "expense",
): Record<MonthKey, ComputedMonthCell> {
	const result = {} as Record<MonthKey, ComputedMonthCell>;
	let prevEndCarry = 0;

	for (const month of MONTHS_2026) {
		const planned = plannedByMonth[month] ?? 0;
		const actual = actualByMonth[month] ?? 0;
		const active = kind === "expense" && isRolloverActiveInMonth(rollover, month);
		const adjustment = rollover.adjustments[month] ?? 0;

		let priorRollover = 0;
		if (active) {
			priorRollover =
				(month === rollover.enabledFromMonth
					? rollover.startingBalance
					: prevEndCarry) + adjustment;
		}

		const remaining =
			kind === "income"
				? actual - planned
				: priorRollover + planned - actual;
		const endCarry = active ? remaining : 0;

		result[month] = {
			month,
			planned,
			actual,
			priorRollover,
			rolloverActive: active,
			remaining,
			endCarry,
		};
		prevEndCarry = endCarry;
	}

	return result;
}

export function getFutureOverwriteMonths(
	plannedByMonth: Record<MonthKey, number>,
	fromMonth: MonthKey,
): MonthKey[] {
	const base = plannedByMonth[fromMonth] ?? 0;
	return MONTHS_2026.filter((m) => m > fromMonth && (plannedByMonth[m] ?? 0) !== base);
}

export function getQuickFillAmount(
	plannedByMonth: Record<MonthKey, number>,
	actualByMonth: Record<MonthKey, number>,
	scheduledAmount: number,
	month: MonthKey,
	strategy: QuickFillStrategy,
): number {
	const idx = MONTHS_2026.indexOf(month);
	if (strategy === "scheduled") return scheduledAmount;
	if (strategy === "last_month_planned") {
		const prev = MONTHS_2026[Math.max(0, idx - 1)];
		return plannedByMonth[prev] ?? 0;
	}
	if (strategy === "last_month_actual") {
		const prev = MONTHS_2026[Math.max(0, idx - 1)];
		return actualByMonth[prev] ?? 0;
	}
	// three_month_avg_actual
	const start = Math.max(0, idx - 3);
	const slice = MONTHS_2026.slice(start, idx);
	if (slice.length === 0) return 0;
	const total = slice.reduce((sum, m) => sum + (actualByMonth[m] ?? 0), 0);
	return Math.round(total / slice.length);
}

export interface ComputedForecastView {
	categorySeries: Record<string, Record<MonthKey, ComputedMonthCell>>;
	groupSeries: Record<string, Record<MonthKey, ComputedMonthCell>>;
	flexBudgetSeries: Record<MonthKey, ComputedMonthCell>;
	summaryByMonth: Record<MonthKey, ComputedSummary>;
	rolloverTargets: Array<{
		id: string;
		label: string;
		kind: "category" | "group" | "flex_budget";
		currentCarry: number;
		remaining: number;
	}>;
}

export function computeForecastView(state: ForecastState): ComputedForecastView {
	const categorySeries: Record<string, Record<MonthKey, ComputedMonthCell>> = {};
	for (const cat of state.categories) {
		categorySeries[cat.id] = computeMonthlySeries(
			cat.plannedByMonth,
			cat.actualByMonth,
			cat.rollover,
			cat.kind,
		);
	}

	const groupSeries: Record<string, Record<MonthKey, ComputedMonthCell>> = {};
	for (const group of state.groups) {
		const children = state.categories.filter(
			(c) => c.groupId === group.id && !c.isHidden,
		);
		const combinedActual = {} as Record<MonthKey, number>;
		for (const month of MONTHS_2026) {
			combinedActual[month] = children.reduce(
				(sum, c) => sum + (c.actualByMonth[month] ?? 0),
				0,
			);
		}
		if (group.budgetingMode === "by_group") {
			groupSeries[group.id] = computeMonthlySeries(
				group.groupPlannedByMonth,
				combinedActual,
				group.groupRollover,
				group.kind,
			);
		} else {
			const derived = {} as Record<MonthKey, ComputedMonthCell>;
			for (const month of MONTHS_2026) {
				const cells = children.map((c) => categorySeries[c.id][month]);
				derived[month] = {
					month,
					planned: cells.reduce((s, c) => s + c.planned, 0),
					actual: cells.reduce((s, c) => s + c.actual, 0),
					priorRollover: cells.reduce((s, c) => s + c.priorRollover, 0),
					rolloverActive: cells.some((c) => c.rolloverActive),
					remaining: cells.reduce((s, c) => s + c.remaining, 0),
					endCarry: cells.reduce((s, c) => s + c.endCarry, 0),
				};
			}
			groupSeries[group.id] = derived;
		}
	}

	// Compute Flex Budget actuals across all visible Flex-bucket items
	const flexActualByMonth = {} as Record<MonthKey, number>;
	for (const month of MONTHS_2026) {
		let sum = 0;
		for (const group of state.groups) {
			if (group.kind !== "expense") continue;
			if (group.budgetingMode === "by_group") {
				if (group.groupFlexBucket === "flex") {
					sum += groupSeries[group.id][month].actual;
				}
			} else {
				for (const cat of state.categories) {
					if (cat.groupId === group.id && !cat.isHidden && cat.flexBucket === "flex") {
						sum += cat.actualByMonth[month] ?? 0;
					}
				}
			}
		}
		flexActualByMonth[month] = sum;
	}

	const flexBudgetSeries = computeMonthlySeries(
		state.flexBudget.plannedByMonth,
		flexActualByMonth,
		state.flexBudget.rollover,
		"expense",
	);

	// Compute summaries for every month
	const summaryByMonth = {} as Record<MonthKey, ComputedSummary>;
	for (const month of MONTHS_2026) {
		let expectedIncome = 0;
		let actualIncome = state.uncategorizedInflowByMonth[month] ?? 0;
		let actualExpenses = state.uncategorizedOutflowByMonth[month] ?? 0;

		const buckets: ComputedSummary["buckets"] = {
			fixed: { planned: 0, actual: 0, priorRollover: 0, remaining: 0 },
			non_monthly: { planned: 0, actual: 0, priorRollover: 0, remaining: 0 },
			flex: { planned: 0, actual: 0, priorRollover: 0, remaining: 0 },
		};

		// Visible groups & categories
		let categoryLayoutPlannedExpenses = 0;
		for (const group of state.groups) {
			if (group.kind === "income") {
				const gCell = groupSeries[group.id][month];
				expectedIncome += gCell.planned;
				actualIncome += gCell.actual;
				continue;
			}

			if (group.budgetingMode === "by_group") {
				const gCell = groupSeries[group.id][month];
				categoryLayoutPlannedExpenses += gCell.planned;
				actualExpenses += gCell.actual;
				if (group.groupFlexBucket !== "flex") {
					const b = buckets[group.groupFlexBucket];
					b.planned += gCell.planned;
					b.actual += gCell.actual;
					b.priorRollover += gCell.priorRollover;
					b.remaining += gCell.remaining;
				}
			} else {
				const children = state.categories.filter(
					(c) => c.groupId === group.id && !c.isHidden,
				);
				for (const cat of children) {
					const cell = categorySeries[cat.id][month];
					categoryLayoutPlannedExpenses += cell.planned;
					actualExpenses += cell.actual;
					if (cat.flexBucket !== "flex") {
						const b = buckets[cat.flexBucket];
						b.planned += cell.planned;
						b.actual += cell.actual;
						b.priorRollover += cell.priorRollover;
						b.remaining += cell.remaining;
					}
				}
			}
		}

		// Hidden categories with non-zero actual or rollover still count in totals!
		for (const cat of state.categories) {
			if (!cat.isHidden || cat.kind !== "expense") continue;
			const cell = categorySeries[cat.id][month];
			if (cell.actual !== 0 || cell.priorRollover !== 0 || cell.planned !== 0) {
				categoryLayoutPlannedExpenses += cell.planned;
				actualExpenses += cell.actual;
				if (cat.flexBucket !== "flex") {
					const b = buckets[cat.flexBucket];
					b.planned += cell.planned;
					b.actual += cell.actual;
					b.priorRollover += cell.priorRollover;
					b.remaining += cell.remaining;
				}
			}
		}

		// Flex bucket summary always uses lump-sum Flex Budget in Flex Layout
		const flexCell = flexBudgetSeries[month];
		buckets.flex = {
			planned: flexCell.planned,
			actual: flexCell.actual,
			priorRollover: flexCell.priorRollover,
			remaining: flexCell.remaining,
		};

		const plannedExpenses =
			state.layout === "flex"
				? buckets.fixed.planned +
					buckets.non_monthly.planned +
					buckets.flex.planned
				: categoryLayoutPlannedExpenses;

		const plannedGoals = state.goals.reduce(
			(s, g) => s + (g.plannedByMonth[month] ?? 0),
			0,
		);
		const actualGoals = state.goals.reduce(
			(s, g) => s + (g.actualContributionByMonth[month] ?? 0),
			0,
		);

		summaryByMonth[month] = {
			expectedIncome,
			actualIncome,
			plannedExpenses,
			actualExpenses,
			plannedGoals,
			actualGoals,
			// Strict invariant: Rollover & Move Rollover NEVER affect Left to Budget
			leftToBudget: expectedIncome - plannedExpenses - plannedGoals,
			actualCashFlow: actualIncome - actualExpenses,
			uncategorizedOutflow: state.uncategorizedOutflowByMonth[month] ?? 0,
			uncategorizedInflow: state.uncategorizedInflowByMonth[month] ?? 0,
			buckets,
		};
	}

	// Active rollover targets in the selected month (for Move Rollover dialog)
	const rolloverTargets: ComputedForecastView["rolloverTargets"] = [];
	const m = state.selectedMonth;

	if (flexBudgetSeries[m].rolloverActive) {
		rolloverTargets.push({
			id: "flex-budget",
			label: "Flex Budget (Lump Sum)",
			kind: "flex_budget",
			currentCarry: flexBudgetSeries[m].priorRollover,
			remaining: flexBudgetSeries[m].remaining,
		});
	}
	for (const group of state.groups) {
		if (group.kind !== "expense") continue;
		if (group.budgetingMode === "by_group") {
			const cell = groupSeries[group.id][m];
			if (cell.rolloverActive) {
				rolloverTargets.push({
					id: group.id,
					label: `${group.name} (By Group)`,
					kind: "group",
					currentCarry: cell.priorRollover,
					remaining: cell.remaining,
				});
			}
		} else {
			for (const cat of state.categories) {
				if (cat.groupId !== group.id) continue;
				const cell = categorySeries[cat.id][m];
				if (cell.rolloverActive) {
					rolloverTargets.push({
						id: cat.id,
						label: cat.isHidden ? `${cat.name} (Hidden)` : cat.name,
						kind: "category",
						currentCarry: cell.priorRollover,
						remaining: cell.remaining,
					});
				}
			}
		}
	}

	return {
		categorySeries,
		groupSeries,
		flexBudgetSeries,
		summaryByMonth,
		rolloverTargets,
	};
}

export type PlannedTarget =
	| { kind: "category"; id: string }
	| { kind: "group"; id: string }
	| { kind: "flex_budget" };

export interface ForecastActions {
	setLayout: (layout: ForecastLayout) => void;
	setHorizon: (horizon: CalendarHorizon) => void;
	setSelectedMonth: (month: MonthKey) => void;
	toggleHideAmounts: () => void;
	setPlanned: (
		target: PlannedTarget,
		month: MonthKey,
		amount: number,
		applyToFuture: boolean,
	) => void;
	toggleGroupBudgetingMode: (groupId: string) => void;
	setFlexBucket: (
		target: { kind: "category" | "group"; id: string },
		bucket: FlexBucket,
	) => void;
	toggleRollover: (target: PlannedTarget, month: MonthKey) => void;
	resetRollover: (
		target: PlannedTarget,
		month: MonthKey,
		newCarryAmount: number,
	) => void;
	moveRollover: (
		fromId: string,
		toId: string,
		amount: number,
		month: MonthKey,
	) => void;
	applyQuickFill: (
		strategy: QuickFillStrategy,
		month: MonthKey,
		applyToFuture: boolean,
		target?: PlannedTarget,
	) => void;
	categorizeUncategorized: (month: MonthKey, categoryId: string) => void;
	resetDemo: () => void;
}

function updatePlannedRecord(
	record: Record<MonthKey, number>,
	month: MonthKey,
	amount: number,
	applyToFuture: boolean,
): Record<MonthKey, number> {
	const next = { ...record };
	if (!applyToFuture) {
		next[month] = amount;
		return next;
	}
	for (const m of MONTHS_2026) {
		if (m >= month) next[m] = amount;
	}
	return next;
}

function toggleRolloverConfig(
	config: RolloverConfig,
	month: MonthKey,
): RolloverConfig {
	const currentlyActive = isRolloverActiveInMonth(config, month);
	if (currentlyActive) {
		// Non-destructive disable: zero from chosen month forward without touching history
		return {
			...config,
			disabledFromMonth: month,
		};
	}
	// Enable from chosen month forward
	return {
		...config,
		enabledFromMonth:
			config.enabledFromMonth && config.enabledFromMonth <= month
				? config.enabledFromMonth
				: month,
		disabledFromMonth: null,
	};
}

export function useForecastPrototypeState(): {
	state: ForecastState;
	computed: ComputedForecastView;
	actions: ForecastActions;
} {
	const [state, setState] = useState<ForecastState>(createInitialForecastState);

	const computed = useMemo(() => computeForecastView(state), [state]);

	const setLayout = useCallback((layout: ForecastLayout) => {
		setState((prev) => ({
			...prev,
			layout,
			lastActionNote:
				layout === "flex"
					? "Switched to Flex Layout — lump-sum Flex Budget active; individual Flex category plans preserved."
					: "Switched to Category Layout — individual category Planned values restored losslessly.",
		}));
	}, []);

	const setHorizon = useCallback((horizon: CalendarHorizon) => {
		setState((prev) => ({ ...prev, horizon }));
	}, []);

	const setSelectedMonth = useCallback((selectedMonth: MonthKey) => {
		setState((prev) => ({ ...prev, selectedMonth }));
	}, []);

	const toggleHideAmounts = useCallback(() => {
		setState((prev) => ({ ...prev, hideAmounts: !prev.hideAmounts }));
	}, []);

	const setPlanned = useCallback(
		(
			target: PlannedTarget,
			month: MonthKey,
			amount: number,
			applyToFuture: boolean,
		) => {
			setState((prev) => {
				const note = applyToFuture
					? `Updated Planned for ${MONTH_SHORT_LABELS[month]} & all future months.`
					: `Updated Planned for ${MONTH_SHORT_LABELS[month]} only.`;
				if (target.kind === "flex_budget") {
					return {
						...prev,
						flexBudget: {
							...prev.flexBudget,
							plannedByMonth: updatePlannedRecord(
								prev.flexBudget.plannedByMonth,
								month,
								amount,
								applyToFuture,
							),
						},
						lastActionNote: `${note} (Individual Flex category plans untouched.)`,
					};
				}
				if (target.kind === "group") {
					return {
						...prev,
						groups: prev.groups.map((g) =>
							g.id === target.id
								? {
										...g,
										groupPlannedByMonth: updatePlannedRecord(
											g.groupPlannedByMonth,
											month,
											amount,
											applyToFuture,
										),
									}
								: g,
						),
						lastActionNote: note,
					};
				}
				return {
					...prev,
					categories: prev.categories.map((c) =>
						c.id === target.id
							? {
									...c,
									plannedByMonth: updatePlannedRecord(
										c.plannedByMonth,
										month,
										amount,
										applyToFuture,
									),
								}
							: c,
					),
					lastActionNote: note,
				};
			});
		},
		[],
	);

	const toggleGroupBudgetingMode = useCallback((groupId: string) => {
		setState((prev) => ({
			...prev,
			groups: prev.groups.map((g) => {
				if (g.id !== groupId || g.kind === "income") return g;
				const nextMode: GroupBudgetingMode =
					g.budgetingMode === "by_group" ? "by_category" : "by_group";
				return { ...g, budgetingMode: nextMode };
			}),
			lastActionNote:
				"Toggled Group-Level Budgeting (By Group ↔ By Category) losslessly.",
		}));
	}, []);

	const setFlexBucket = useCallback(
		(target: { kind: "category" | "group"; id: string }, bucket: FlexBucket) => {
			setState((prev) => {
				if (target.kind === "group") {
					return {
						...prev,
						groups: prev.groups.map((g) =>
							g.id === target.id ? { ...g, groupFlexBucket: bucket } : g,
						),
						lastActionNote: `Moved group to ${FLEX_BUCKET_LABELS[bucket]} bucket.`,
					};
				}
				return {
					...prev,
					categories: prev.categories.map((c) =>
						c.id === target.id ? { ...c, flexBucket: bucket } : c,
					),
					lastActionNote: `Moved category to ${FLEX_BUCKET_LABELS[bucket]} bucket.`,
				};
			});
		},
		[],
	);

	const toggleRollover = useCallback((target: PlannedTarget, month: MonthKey) => {
		setState((prev) => {
			if (target.kind === "flex_budget") {
				return {
					...prev,
					flexBudget: {
						...prev.flexBudget,
						rollover: toggleRolloverConfig(prev.flexBudget.rollover, month),
					},
					lastActionNote: `Toggled Flex Budget Rollover from ${MONTH_SHORT_LABELS[month]} forward (historical months preserved).`,
				};
			}
			if (target.kind === "group") {
				return {
					...prev,
					groups: prev.groups.map((g) =>
						g.id === target.id
							? {
									...g,
									groupRollover: toggleRolloverConfig(g.groupRollover, month),
								}
							: g,
					),
					lastActionNote: `Toggled group Rollover from ${MONTH_SHORT_LABELS[month]} forward (historical months preserved).`,
				};
			}
			return {
				...prev,
				categories: prev.categories.map((c) =>
					c.id === target.id
						? { ...c, rollover: toggleRolloverConfig(c.rollover, month) }
						: c,
				),
				lastActionNote: `Toggled category Rollover from ${MONTH_SHORT_LABELS[month]} forward (historical months preserved).`,
			};
		});
	}, []);

	const resetRollover = useCallback(
		(target: PlannedTarget, month: MonthKey, newCarryAmount: number) => {
			setState((prev) => {
				const currentComputed = computeForecastView(prev);
				const applyReset = (
					config: RolloverConfig,
					currentCarry: number,
				): RolloverConfig => {
					const delta = newCarryAmount - currentCarry;
					return {
						...config,
						adjustments: {
							...config.adjustments,
							[month]: (config.adjustments[month] ?? 0) + delta,
						},
					};
				};

				if (target.kind === "flex_budget") {
					const carry = currentComputed.flexBudgetSeries[month].priorRollover;
					return {
						...prev,
						flexBudget: {
							...prev.flexBudget,
							rollover: applyReset(prev.flexBudget.rollover, carry),
						},
						lastActionNote: `Reset Flex Budget Rollover in ${MONTH_SHORT_LABELS[month]} (Left to Budget unchanged).`,
					};
				}
				if (target.kind === "group") {
					const carry = currentComputed.groupSeries[target.id][month].priorRollover;
					return {
						...prev,
						groups: prev.groups.map((g) =>
							g.id === target.id
								? { ...g, groupRollover: applyReset(g.groupRollover, carry) }
								: g,
						),
						lastActionNote: `Reset group Rollover in ${MONTH_SHORT_LABELS[month]} (Left to Budget unchanged).`,
					};
				}
				const carry = currentComputed.categorySeries[target.id][month].priorRollover;
				return {
					...prev,
					categories: prev.categories.map((c) =>
						c.id === target.id
							? { ...c, rollover: applyReset(c.rollover, carry) }
							: c,
					),
					lastActionNote: `Reset category Rollover in ${MONTH_SHORT_LABELS[month]} (Left to Budget unchanged).`,
				};
			});
		},
		[],
	);

	const moveRollover = useCallback(
		(fromId: string, toId: string, amount: number, month: MonthKey) => {
			if (!amount || fromId === toId) return;
			setState((prev) => {
				const adjust = (config: RolloverConfig, delta: number): RolloverConfig => ({
					...config,
					adjustments: {
						...config.adjustments,
						[month]: (config.adjustments[month] ?? 0) + delta,
					},
				});

				const deltaFor = (id: string) =>
					id === fromId ? -amount : id === toId ? amount : 0;

				return {
					...prev,
					flexBudget:
						deltaFor("flex-budget") !== 0
							? {
									...prev.flexBudget,
									rollover: adjust(
										prev.flexBudget.rollover,
										deltaFor("flex-budget"),
									),
								}
							: prev.flexBudget,
					groups: prev.groups.map((g) =>
						deltaFor(g.id) !== 0
							? { ...g, groupRollover: adjust(g.groupRollover, deltaFor(g.id)) }
							: g,
					),
					categories: prev.categories.map((c) =>
						deltaFor(c.id) !== 0
							? { ...c, rollover: adjust(c.rollover, deltaFor(c.id)) }
							: c,
					),
					lastActionNote: `Moved Rollover in ${MONTH_SHORT_LABELS[month]} — Left to Budget unchanged.`,
				};
			});
		},
		[],
	);

	const applyQuickFill = useCallback(
		(
			strategy: QuickFillStrategy,
			month: MonthKey,
			applyToFuture: boolean,
			target?: PlannedTarget,
		) => {
			setState((prev) => {
				const labels: Record<QuickFillStrategy, string> = {
					last_month_planned: "Last Month's Planned",
					last_month_actual: "Last Month's Actual",
					three_month_avg_actual: "3-Month Average Actual",
					scheduled: "Scheduled Transactions",
				};

				if (target?.kind === "flex_budget") {
					const computedNow = computeForecastView(prev);
					const actualsMap = {} as Record<MonthKey, number>;
					for (const m of MONTHS_2026) {
						actualsMap[m] = computedNow.flexBudgetSeries[m].actual;
					}
					const nextVal = getQuickFillAmount(
						prev.flexBudget.plannedByMonth,
						actualsMap,
						0,
						month,
						strategy,
					);
					return {
						...prev,
						flexBudget: {
							...prev.flexBudget,
							plannedByMonth: updatePlannedRecord(
								prev.flexBudget.plannedByMonth,
								month,
								nextVal,
								applyToFuture,
							),
						},
						lastActionNote: `Quick-Filled Flex Budget from ${labels[strategy]}.`,
					};
				}

				const categories = prev.categories.map((cat) => {
					if (cat.isHidden) return cat;
					if (target && (target.kind !== "category" || target.id !== cat.id)) {
						return cat;
					}
					const group = prev.groups.find((g) => g.id === cat.groupId);
					if (!target && group?.budgetingMode === "by_group") return cat;
					const nextVal = getQuickFillAmount(
						cat.plannedByMonth,
						cat.actualByMonth,
						cat.scheduledAmount,
						month,
						strategy,
					);
					return {
						...cat,
						plannedByMonth: updatePlannedRecord(
							cat.plannedByMonth,
							month,
							nextVal,
							applyToFuture,
						),
					};
				});

				const groups = prev.groups.map((group) => {
					if (group.budgetingMode !== "by_group") return group;
					if (target && (target.kind !== "group" || target.id !== group.id)) {
						return group;
					}
					const children = prev.categories.filter(
						(c) => c.groupId === group.id && !c.isHidden,
					);
					const actualsMap = {} as Record<MonthKey, number>;
					for (const m of MONTHS_2026) {
						actualsMap[m] = children.reduce(
							(s, c) => s + (c.actualByMonth[m] ?? 0),
							0,
						);
					}
					const sched = children.reduce((s, c) => s + c.scheduledAmount, 0);
					const nextVal = getQuickFillAmount(
						group.groupPlannedByMonth,
						actualsMap,
						sched,
						month,
						strategy,
					);
					return {
						...group,
						groupPlannedByMonth: updatePlannedRecord(
							group.groupPlannedByMonth,
							month,
							nextVal,
							applyToFuture,
						),
					};
				});

				return {
					...prev,
					categories,
					groups,
					lastActionNote: `Quick-Filled from ${labels[strategy]}${applyToFuture ? " (+ future months)" : ""}.`,
				};
			});
		},
		[],
	);

	const categorizeUncategorized = useCallback(
		(month: MonthKey, categoryId: string) => {
			setState((prev) => {
				const amount = prev.uncategorizedOutflowByMonth[month] ?? 0;
				if (amount <= 0) return prev;
				return {
					...prev,
					uncategorizedOutflowByMonth: {
						...prev.uncategorizedOutflowByMonth,
						[month]: 0,
					},
					categories: prev.categories.map((c) =>
						c.id === categoryId
							? {
									...c,
									actualByMonth: {
										...c.actualByMonth,
										[month]: (c.actualByMonth[month] ?? 0) + amount,
									},
									recentTransactions: [
										{
											id: `uncat-${Date.now()}`,
											date: "May 17",
											payee: "Corner Market (Categorized)",
											amount,
										},
										...c.recentTransactions,
									],
								}
							: c,
					),
					lastActionNote:
						"Categorized uncategorized spending into Shopping & Household.",
				};
			});
		},
		[],
	);

	const resetDemo = useCallback(() => {
		setState(createInitialForecastState());
	}, []);

	const actions = useMemo<ForecastActions>(
		() => ({
			setLayout,
			setHorizon,
			setSelectedMonth,
			toggleHideAmounts,
			setPlanned,
			toggleGroupBudgetingMode,
			setFlexBucket,
			toggleRollover,
			resetRollover,
			moveRollover,
			applyQuickFill,
			categorizeUncategorized,
			resetDemo,
		}),
		[
			setLayout,
			setHorizon,
			setSelectedMonth,
			toggleHideAmounts,
			setPlanned,
			toggleGroupBudgetingMode,
			setFlexBucket,
			toggleRollover,
			resetRollover,
			moveRollover,
			applyQuickFill,
			categorizeUncategorized,
			resetDemo,
		],
	);

	return { state, computed, actions };
}

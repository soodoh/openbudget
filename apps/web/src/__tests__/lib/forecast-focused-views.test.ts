import { describe, expect, it } from "vitest";
import { transactionAmountForCategories } from "@/components/budget/forecast-dialogs";
import {
	categoryIdsForTarget,
	computeFlexAllocation,
	computeMonthPacing,
	filterForecastCalendarRows,
	filterForecastMonthRows,
	formatOverwrittenMonthsLabel,
	sumForecastCalendarTotals,
} from "@/components/budget/forecast-focused-views";
import { buildForecastFormulaBreakdown } from "@/components/budget/forecast-progress-bar";
import type {
	ForecastCalendarRow,
	ForecastMonthRow,
	ForecastMonthTotals,
	ForecastStructureGroup,
} from "@/lib/contracts/forecast";
import type { TransactionDto } from "@/lib/contracts/ledger";
import { formatCurrency } from "@/lib/currency";
import { spanContaining } from "@/lib/planning/forecast-rollover";

const structureGroups: ForecastStructureGroup[] = [
	{
		id: "grp-income",
		name: "Income",
		kind: "income",
		isHidden: false,
		budgetingScope: "by_category",
		flexBucket: "flex",
		categories: [
			{
				id: "cat-salary",
				groupId: "grp-income",
				name: "Salary",
				isHidden: false,
				flexBucket: "flex",
			},
		],
	},
	{
		id: "grp-bills",
		name: "Bills",
		kind: "expense",
		isHidden: false,
		budgetingScope: "by_category",
		flexBucket: "fixed",
		categories: [
			{
				id: "cat-rent",
				groupId: "grp-bills",
				name: "Rent",
				isHidden: false,
				flexBucket: "fixed",
			},
			{
				id: "cat-auto",
				groupId: "grp-bills",
				name: "Auto Insurance",
				isHidden: false,
				flexBucket: "non_monthly",
			},
		],
	},
	{
		id: "grp-kids",
		name: "Kids",
		kind: "expense",
		isHidden: false,
		budgetingScope: "by_group",
		flexBucket: "non_monthly",
		categories: [
			{
				id: "cat-school",
				groupId: "grp-kids",
				name: "School",
				isHidden: false,
				flexBucket: "non_monthly",
			},
		],
	},
	{
		id: "grp-daily",
		name: "Everyday",
		kind: "expense",
		isHidden: false,
		budgetingScope: "by_category",
		flexBucket: "flex",
		categories: [
			{
				id: "cat-groceries",
				groupId: "grp-daily",
				name: "Groceries",
				isHidden: false,
				flexBucket: "flex",
			},
			{
				id: "cat-dining",
				groupId: "grp-daily",
				name: "Dining Out",
				isHidden: false,
				flexBucket: "flex",
			},
		],
	},
];

const salaryRow: ForecastMonthRow = {
	target: { kind: "category", categoryId: "cat-salary" },
	name: "Salary",
	groupId: "grp-income",
	groupName: "Income",
	groupKind: "income",
	flexBucket: null,
	planned: 500_000,
	actual: 500_000,
	rolloverActive: false,
	rolloverCarry: 0,
	remaining: 0,
};

const rentRow: ForecastMonthRow = {
	target: { kind: "category", categoryId: "cat-rent" },
	name: "Rent",
	groupId: "grp-bills",
	groupName: "Bills",
	groupKind: "expense",
	flexBucket: "fixed",
	planned: 200_000,
	actual: 200_000,
	rolloverActive: false,
	rolloverCarry: 0,
	remaining: 0,
};

const autoRow: ForecastMonthRow = {
	target: { kind: "category", categoryId: "cat-auto" },
	name: "Auto Insurance",
	groupId: "grp-bills",
	groupName: "Bills",
	groupKind: "expense",
	flexBucket: "non_monthly",
	planned: 30_000,
	actual: 10_000,
	rolloverActive: true,
	rolloverCarry: 5_000,
	remaining: 25_000,
};

const kidsRow: ForecastMonthRow = {
	target: { kind: "category_group", groupId: "grp-kids" },
	name: "Kids",
	groupId: "grp-kids",
	groupName: "Kids",
	groupKind: "expense",
	flexBucket: "non_monthly",
	planned: 40_000,
	actual: 55_000,
	rolloverActive: false,
	rolloverCarry: 0,
	remaining: -15_000,
	children: [
		{
			categoryId: "cat-school",
			name: "School",
			flexBucket: "non_monthly",
			planned: 0,
			actual: 55_000,
		},
	],
};

const flexBudgetRow: ForecastMonthRow = {
	target: { kind: "flex_budget" },
	name: "Flex Budget",
	groupId: null,
	groupName: null,
	groupKind: "expense",
	flexBucket: "flex",
	planned: 100_000,
	actual: 85_000,
	rolloverActive: false,
	rolloverCarry: 0,
	remaining: 15_000,
};

const groceriesRow: ForecastMonthRow = {
	target: { kind: "category", categoryId: "cat-groceries" },
	name: "Groceries",
	groupId: "grp-daily",
	groupName: "Everyday",
	groupKind: "expense",
	flexBucket: "flex",
	planned: 60_000,
	actual: 50_000,
	rolloverActive: false,
	rolloverCarry: 0,
	remaining: 10_000,
};

const diningRow: ForecastMonthRow = {
	target: { kind: "category", categoryId: "cat-dining" },
	name: "Dining Out",
	groupId: "grp-daily",
	groupName: "Everyday",
	groupKind: "expense",
	flexBucket: "flex",
	planned: 20_000,
	actual: 35_000,
	rolloverActive: false,
	rolloverCarry: 0,
	remaining: -15_000,
};

describe("Forecast Focused Views, Allocation, Pacing, and Overwrite Labels", () => {
	it("filters month rows across built-in Focused Views in Flex Layout and Category Layout", () => {
		const flexRows = [salaryRow, rentRow, autoRow, kidsRow, flexBudgetRow];
		const flexSubRows = [groceriesRow, diningRow];

		const overspentFlex = filterForecastMonthRows({
			rows: flexRows,
			flexRows: flexSubRows,
			groups: structureGroups,
			view: "overspent",
			bucketFilter: "all",
			search: "",
		});
		expect(overspentFlex.rows.map((r) => r.name)).toEqual(["Kids"]);
		expect(overspentFlex.flexRows).toEqual([]);

		const underBudgetFlex = filterForecastMonthRows({
			rows: flexRows,
			flexRows: flexSubRows,
			groups: structureGroups,
			view: "under_budget",
			bucketFilter: "all",
			search: "",
		});
		expect(underBudgetFlex.rows.map((r) => r.name)).toEqual([
			"Auto Insurance",
			"Flex Budget",
		]);
		expect(underBudgetFlex.flexRows.map((r) => r.name)).toEqual([
			"Groceries",
			"Dining Out",
		]);

		const categoryRows = [
			salaryRow,
			rentRow,
			autoRow,
			kidsRow,
			groceriesRow,
			diningRow,
		];
		const overspentCat = filterForecastMonthRows({
			rows: categoryRows,
			flexRows: [],
			groups: structureGroups,
			view: "overspent",
			bucketFilter: "all",
			search: "",
		});
		expect(overspentCat.rows.map((r) => r.name)).toEqual([
			"Kids",
			"Dining Out",
		]);
	});

	it("filters custom saved Focused Views across categories, By Group rows, and Flex Budget", () => {
		const flexRows = [salaryRow, rentRow, autoRow, kidsRow, flexBudgetRow];
		const flexSubRows = [groceriesRow, diningRow];

		const withFlexAndGroup = filterForecastMonthRows({
			rows: flexRows,
			flexRows: flexSubRows,
			groups: structureGroups,
			view: new Set(["cat-school", "cat-groceries"]),
			bucketFilter: "all",
			search: "",
		});
		expect(withFlexAndGroup.rows.map((r) => r.name)).toEqual([
			"Kids",
			"Flex Budget",
		]);
		expect(withFlexAndGroup.flexRows.map((r) => r.name)).toEqual(["Groceries"]);

		const withoutFlex = filterForecastMonthRows({
			rows: flexRows,
			flexRows: flexSubRows,
			groups: structureGroups,
			view: new Set(["cat-rent"]),
			bucketFilter: "all",
			search: "",
		});
		expect(withoutFlex.rows.map((r) => r.name)).toEqual(["Rent"]);
		expect(withoutFlex.flexRows).toEqual([]);

		const emptySaved = filterForecastMonthRows({
			rows: flexRows,
			flexRows: flexSubRows,
			groups: structureGroups,
			view: new Set(),
			bucketFilter: "all",
			search: "",
		});
		expect(emptySaved.rows).toEqual([]);
	});

	it("filters 12-month Yearly Calendar rows by Focused View and search", () => {
		const toCalendarRow = (row: ForecastMonthRow): ForecastCalendarRow => ({
			target: row.target,
			name: row.name,
			groupId: row.groupId,
			groupName: row.groupName,
			groupKind: row.groupKind,
			flexBucket: row.flexBucket,
			months: [
				{
					month: "2026-05",
					planned: row.planned,
					actual: row.actual,
					rolloverActive: row.rolloverActive,
					rolloverCarry: row.rolloverCarry,
					remaining: row.remaining,
					children: row.children,
				},
			],
			annualProjectedActual: row.planned,
			annualFullYearPlanned: row.planned,
		});
		const calendarRows = [salaryRow, rentRow, kidsRow, flexBudgetRow].map(
			toCalendarRow,
		);

		expect(
			filterForecastCalendarRows({
				rows: calendarRows,
				groups: structureGroups,
				view: "overspent",
				referenceMonth: "2026-05",
				search: "",
			}).map((r) => r.name),
		).toEqual(["Kids"]);

		expect(
			filterForecastCalendarRows({
				rows: calendarRows,
				groups: structureGroups,
				view: new Set(["cat-dining"]),
				referenceMonth: "2026-05",
				search: "",
			}).map((r) => r.name),
		).toEqual(["Flex Budget"]);

		// Search in Yearly Calendar matches By Group child categories and Flex-bucket categories
		expect(
			filterForecastCalendarRows({
				rows: calendarRows,
				groups: structureGroups,
				view: "all",
				referenceMonth: "2026-05",
				search: "school",
			}).map((r) => r.name),
		).toEqual(["Kids"]);
		expect(
			filterForecastCalendarRows({
				rows: calendarRows,
				groups: structureGroups,
				view: "all",
				referenceMonth: "2026-05",
				search: "groceries",
			}).map((r) => r.name),
		).toEqual(["Flex Budget"]);
		expect(
			filterForecastCalendarRows({
				rows: calendarRows,
				groups: structureGroups,
				view: "all",
				referenceMonth: "2026-05",
				search: "everyday",
			}).map((r) => r.name),
		).toEqual(["Flex Budget"]);
	});

	it("computes Flex Layout proportional allocation percentages and bucket balances", () => {
		const totals: ForecastMonthTotals = {
			expectedIncome: 500_000,
			plannedExpenses: 370_000,
			plannedGoals: 0,
			leftToBudget: 130_000,
			actualIncome: 500_000,
			actualExpenses: 350_000,
			actualCashFlow: 150_000,
		};
		const allocation = computeFlexAllocation(
			[salaryRow, rentRow, autoRow, kidsRow, flexBudgetRow],
			totals,
		);

		expect(allocation.buckets.fixed).toEqual({
			planned: 200_000,
			actual: 200_000,
			remaining: 0,
			percent: 40,
			barWidthPercent: 40,
		});
		expect(allocation.buckets.non_monthly).toEqual({
			planned: 70_000,
			actual: 65_000,
			remaining: 10_000,
			percent: 14,
			barWidthPercent: 14,
		});
		expect(allocation.buckets.flex).toEqual({
			planned: 100_000,
			actual: 85_000,
			remaining: 15_000,
			percent: 20,
			barWidthPercent: 20,
		});
		expect(allocation.leftToBudgetPercent).toBe(26);

		// Hidden active categories with Planned expenses contribute to their Flex Bucket
		const hiddenNonMonthlyRow: ForecastMonthRow = {
			target: { kind: "category", categoryId: "cat-hidden-gifts" },
			name: "Hidden Gifts",
			groupId: "grp-daily",
			groupName: "Everyday",
			groupKind: "expense",
			flexBucket: "non_monthly",
			planned: 50_000,
			actual: 0,
			rolloverActive: false,
			rolloverCarry: 0,
			remaining: 50_000,
		};
		const totalsWithHidden: ForecastMonthTotals = {
			...totals,
			plannedExpenses: 420_000,
			leftToBudget: 80_000,
		};
		const allocationWithHidden = computeFlexAllocation(
			[
				salaryRow,
				rentRow,
				autoRow,
				kidsRow,
				flexBudgetRow,
				hiddenNonMonthlyRow,
			],
			totalsWithHidden,
		);
		expect(allocationWithHidden.buckets.non_monthly.planned).toBe(120_000);
		expect(allocationWithHidden.buckets.non_monthly.percent).toBe(24);
		expect(allocationWithHidden.leftToBudgetPercent).toBe(16);
	});

	it("excludes opening, adjustment, hidden, and transfer entries in transactionAmountForCategories", () => {
		const baseTxn: TransactionDto = {
			id: "txn-1",
			accountId: "acc-1",
			accountName: "Checking",
			date: "2026-05-10",
			amount: -5_000,
			payeeId: null,
			payeeName: "Payee",
			categoryId: null,
			categoryName: null,
			memo: null,
			originalStatement: null,
			cleared: true,
			reconciled: false,
			reviewStatus: "reviewed",
			reviewerId: null,
			reviewNote: null,
			isHidden: false,
			transferTransactionId: null,
			scheduledTransactionId: null,
			importId: null,
			entryKind: "normal",
			tags: [],
			splits: [],
		};

		expect(transactionAmountForCategories(baseTxn, new Set(), true)).toBe(
			-5_000,
		);
		expect(
			transactionAmountForCategories(
				{ ...baseTxn, entryKind: "opening" },
				new Set(),
				true,
			),
		).toBeNull();
		expect(
			transactionAmountForCategories(
				{ ...baseTxn, entryKind: "adjustment" },
				new Set(),
				true,
			),
		).toBeNull();
		expect(
			transactionAmountForCategories(
				{ ...baseTxn, isHidden: true },
				new Set(),
				true,
			),
		).toBeNull();
		expect(
			transactionAmountForCategories(
				{ ...baseTxn, transferTransactionId: "txn-2" },
				new Set(),
				true,
			),
		).toBeNull();

		// Spend from Goal purchases aren't in Actual, so the drill-down skips them.
		const spend = {
			goalId: "goal-japan",
			goalLinkKind: "spend_from_goal",
		} as const;
		expect(
			transactionAmountForCategories({ ...baseTxn, ...spend }, new Set(), true),
		).toBeNull();
		const line = {
			id: "line-1",
			transactionId: "txn-1",
			payeeId: null,
			transferTransactionId: null,
			transferAccountId: null,
			categoryId: "travel",
			categoryName: "Travel",
			amount: -2_000,
			memo: null,
			tags: [],
		};
		const split: TransactionDto = {
			...baseTxn,
			splits: [
				{ ...line, ...spend },
				{ ...line, id: "line-2", amount: -3_000 },
			],
		};
		expect(
			transactionAmountForCategories(split, new Set(["travel"]), false),
		).toBe(-3_000);
	});

	it("computes current-day pacing tick ratio and formats overwrite sub-labels without height changes", () => {
		expect(computeMonthPacing("2026-05", "2026-05-18")).toEqual({
			isCurrentMonth: true,
			currentDay: 18,
			daysInMonth: 31,
			ratio: 18 / 31,
		});
		expect(computeMonthPacing("2026-06", "2026-05-18").isCurrentMonth).toBe(
			false,
		);

		expect(
			formatOverwrittenMonthsLabel({ count: 0, months: [] }, "2026-05"),
		).toBe("Applies from May 2026 onward");
		expect(
			formatOverwrittenMonthsLabel(
				{
					count: 2,
					months: [
						{ month: "2026-07", onward: false },
						{ month: "2026-12", onward: false },
					],
				},
				"2026-05",
			),
		).toBe("Overwrites 2 custom months (Jul, Dec)");
		expect(
			formatOverwrittenMonthsLabel(
				{
					count: 1,
					months: [{ month: "2026-09", onward: true }],
				},
				"2026-05",
			),
		).toBe("Overwrites 1 custom month (Sep onward)");
		expect(
			formatOverwrittenMonthsLabel(
				{
					count: 1,
					months: [{ month: "2027-02", onward: false }],
				},
				"2026-05",
			),
		).toBe("Overwrites 1 custom month (Feb 2027)");
	});

	it("includes non-zero in-month Move Rollover adjustments in buildForecastFormulaBreakdown", () => {
		expect(
			buildForecastFormulaBreakdown({
				row: autoRow,
				currency: "USD",
				formatAmount: formatCurrency,
				hideAmounts: false,
			}),
		).toBe(
			"Prior Rollover (+$50.00) + Planned ($300.00) − Actual ($100.00) = Remaining ($250.00)",
		);

		expect(
			buildForecastFormulaBreakdown({
				row: { ...autoRow, remaining: 20_000 },
				currency: "USD",
				formatAmount: formatCurrency,
				hideAmounts: false,
			}),
		).toBe(
			"Prior Rollover (+$50.00) + Planned ($300.00) + Move Rollover (-$50.00) − Actual ($100.00) = Remaining ($200.00)",
		);

		expect(
			buildForecastFormulaBreakdown({
				row: { ...autoRow, remaining: 32_500 },
				currency: "USD",
				formatAmount: formatCurrency,
				hideAmounts: false,
			}),
		).toBe(
			"Prior Rollover (+$50.00) + Planned ($300.00) + Move Rollover (+$75.00) − Actual ($100.00) = Remaining ($325.00)",
		);
	});

	it("reuses buildForecastRows for categoryIdsForTarget, spanContaining for Rollover spans, and sums annual calendar totals", () => {
		const groupsWithByGroupFlex: ForecastStructureGroup[] = [
			...structureGroups,
			{
				id: "grp-fun",
				name: "Fun",
				kind: "expense",
				isHidden: false,
				budgetingScope: "by_group",
				flexBucket: "flex",
				categories: [
					{
						id: "cat-movies",
						groupId: "grp-fun",
						name: "Movies",
						isHidden: false,
						flexBucket: "fixed",
					},
				],
			},
		];

		expect(
			categoryIdsForTarget(
				{ kind: "category", categoryId: "cat-rent" },
				groupsWithByGroupFlex,
			),
		).toEqual(["cat-rent"]);
		expect(
			categoryIdsForTarget(
				{ kind: "category_group", groupId: "grp-kids" },
				groupsWithByGroupFlex,
			),
		).toEqual(["cat-school"]);
		expect(
			categoryIdsForTarget({ kind: "flex_budget" }, groupsWithByGroupFlex),
		).toEqual(["cat-groceries", "cat-dining", "cat-movies"]);

		const settings = {
			enabled: true,
			startMonth: "2026-06" as const,
			startBalance: 2_500,
			disabledFromMonth: null,
			earlierPeriods: [
				{
					startMonth: "2026-02" as const,
					startBalance: 1_000,
					endMonth: "2026-04" as const,
				},
			],
		};
		expect(spanContaining(settings, "2026-03")).toEqual({
			startMonth: "2026-02",
			startBalance: 1_000,
			endMonth: "2026-04",
		});
		expect(spanContaining(settings, "2026-05")).toBeUndefined();
		expect(spanContaining(settings, "2026-07")).toEqual({
			startMonth: "2026-06",
			startBalance: 2_500,
			endMonth: null,
		});

		const m1: ForecastMonthTotals = {
			expectedIncome: 500_000,
			plannedExpenses: 300_000,
			plannedGoals: 0,
			leftToBudget: 200_000,
			actualIncome: 500_000,
			actualExpenses: 280_000,
			actualCashFlow: 220_000,
		};
		const m2: ForecastMonthTotals = {
			expectedIncome: 500_000,
			plannedExpenses: 350_000,
			plannedGoals: 10_000,
			leftToBudget: 140_000,
			actualIncome: 480_000,
			actualExpenses: 360_000,
			actualCashFlow: 120_000,
		};
		expect(sumForecastCalendarTotals([{ totals: m1 }, { totals: m2 }])).toEqual(
			{
				expectedIncome: 1_000_000,
				plannedExpenses: 650_000,
				plannedGoals: 10_000,
				leftToBudget: 340_000,
				actualIncome: 980_000,
				actualExpenses: 640_000,
				actualCashFlow: 340_000,
			},
		);
	});

	it("filters hiddenRows and hiddenFlexRows consistently across Focused Views, bucket pills, and search", () => {
		const hiddenNonMonthlyOverspent: ForecastMonthRow = {
			target: { kind: "category", categoryId: "cat-hidden-nm" },
			name: "Hidden Travel",
			groupId: "grp-bills",
			groupName: "Bills",
			groupKind: "expense",
			flexBucket: "non_monthly",
			planned: 0,
			actual: 12_000,
			rolloverActive: false,
			rolloverCarry: 0,
			remaining: -12_000,
		};
		const hiddenFlexActive: ForecastMonthRow = {
			target: { kind: "category", categoryId: "cat-hidden-flex" },
			name: "Hidden Snacks",
			groupId: "grp-daily",
			groupName: "Everyday",
			groupKind: "expense",
			flexBucket: "flex",
			planned: 0,
			actual: 4_000,
			rolloverActive: false,
			rolloverCarry: 0,
			remaining: -4_000,
		};
		const groupsWithHidden: ForecastStructureGroup[] = structureGroups.map(
			(group) =>
				group.id === "grp-bills"
					? {
							...group,
							categories: [
								...group.categories,
								{
									id: "cat-hidden-nm",
									groupId: "grp-bills",
									name: "Hidden Travel",
									isHidden: true,
									flexBucket: "non_monthly",
								},
							],
						}
					: group.id === "grp-daily"
						? {
								...group,
								categories: [
									...group.categories,
									{
										id: "cat-hidden-flex",
										groupId: "grp-daily",
										name: "Hidden Snacks",
										isHidden: true,
										flexBucket: "flex",
									},
								],
							}
						: group,
		);
		const flexRows = [salaryRow, rentRow, autoRow, kidsRow, flexBudgetRow];
		const flexSubRows = [groceriesRow, diningRow];

		// Unrelated saved view ("cat-rent") excludes all non-matching hidden rows
		expect(
			filterForecastMonthRows({
				rows: flexRows,
				flexRows: flexSubRows,
				hiddenRows: [hiddenNonMonthlyOverspent],
				hiddenFlexRows: [hiddenFlexActive],
				groups: groupsWithHidden,
				view: new Set(["cat-rent"]),
				bucketFilter: "all",
				search: "",
			}).hiddenRows,
		).toEqual([]);

		// Overspent built-in view includes overspent hidden Non-Monthly row, and excludes hidden Flex row when Flex Budget itself is under budget (+15_000 remaining)
		expect(
			filterForecastMonthRows({
				rows: flexRows,
				flexRows: flexSubRows,
				hiddenRows: [hiddenNonMonthlyOverspent],
				hiddenFlexRows: [hiddenFlexActive],
				groups: groupsWithHidden,
				view: "overspent",
				bucketFilter: "all",
				search: "",
			}).hiddenRows.map((r) => r.name),
		).toEqual(["Hidden Travel"]);

		// Bucket pill "fixed" excludes Non-Monthly and Flex hidden rows; "flex" includes only hiddenFlexRows
		expect(
			filterForecastMonthRows({
				rows: flexRows,
				flexRows: flexSubRows,
				hiddenRows: [hiddenNonMonthlyOverspent],
				hiddenFlexRows: [hiddenFlexActive],
				groups: groupsWithHidden,
				view: "all",
				bucketFilter: "fixed",
				search: "",
			}).hiddenRows,
		).toEqual([]);
		expect(
			filterForecastMonthRows({
				rows: flexRows,
				flexRows: flexSubRows,
				hiddenRows: [hiddenNonMonthlyOverspent],
				hiddenFlexRows: [hiddenFlexActive],
				groups: groupsWithHidden,
				view: "all",
				bucketFilter: "flex",
				search: "",
			}).hiddenRows.map((r) => r.name),
		).toEqual(["Hidden Snacks"]);

		// Searching a hidden Flex-bucket category keeps Flex Budget visible and surfaces the matching hidden Flex row
		const searchHiddenFlex = filterForecastMonthRows({
			rows: flexRows,
			flexRows: flexSubRows,
			hiddenRows: [hiddenNonMonthlyOverspent],
			hiddenFlexRows: [hiddenFlexActive],
			groups: groupsWithHidden,
			view: "all",
			bucketFilter: "all",
			search: "snacks",
		});
		expect(searchHiddenFlex.rows.map((r) => r.name)).toEqual(["Flex Budget"]);
		expect(searchHiddenFlex.hiddenRows.map((r) => r.name)).toEqual([
			"Hidden Snacks",
		]);
	});
});

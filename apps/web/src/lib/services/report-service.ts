import { eq, min } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "@/db/schema";
import {
	accountBalanceSnapshot,
	financialAccount,
	transaction,
} from "@/db/schema";
import {
	type CashFlowGrouping,
	type CashFlowReport,
	cashFlowGroupingModeRefusal,
	DEFAULT_CASH_FLOW_GROUPING,
} from "@/lib/contracts/cash-flow";
import type { Day, Minor, Month } from "@/lib/contracts/common";
import {
	type IncomeExpenseReport,
	type NetWorthReport,
	type SpendingBreakdownReport,
	type SpendingTrendsReport,
	spendingTrendsTotal,
} from "@/lib/contracts/planning";
import {
	compareReportFigures,
	type ReportComparison,
	type ReportComparisonKind,
	reportComparisonWindows,
} from "@/lib/contracts/report-comparison";
import type { ReportDrillDown } from "@/lib/contracts/report-drill-down";
import {
	NO_REPORT_FILTERS,
	type ReportFilters,
} from "@/lib/contracts/report-filters";
import {
	DEFAULT_REPORT_GROUPING,
	type ReportGroupingMode,
} from "@/lib/contracts/report-grouping";
import {
	monthsReportPeriod,
	type ReportDateRange,
	type ReportPeriod,
	reportDateRangeError,
	resolveReportPeriod,
} from "@/lib/contracts/report-period";
import type { InvestmentValuationResolvers } from "@/lib/investments/resolvers";
import { createInvestmentValuationResolvers } from "@/lib/market-data/fx-cache";
import type { FxRateRefresher } from "@/lib/market-data/fx-rate-service";
import { createFxRateService } from "@/lib/market-data/fx-runtime";
import { getTodayInTimezone } from "@/lib/planning/occurrences";
import { requireModeAllows } from "./budget-mode-guard";
import { requireBudget, ServiceError } from "./payee-service";
import { computeCashFlow } from "./reports/cash-flow";
import { countCashFlowExclusions } from "./reports/cash-flow-exclusions";
import {
	computeDrillDown,
	type ReportDrillDownQuery,
} from "./reports/drill-down";
import { computeIncomeExpense } from "./reports/income-expense";
import { computeBalanceTotals, computeNetWorth } from "./reports/net-worth";
import { loadReportFilter, type ReportFilter } from "./reports/report-filter";
import { computeSpendingBreakdown } from "./reports/spending-breakdown";
import { computeSpendingTrends } from "./reports/spending-trends";

type Db = BunSQLiteDatabase<typeof schema>;

export class ReportServiceError extends ServiceError {
	constructor(status: ServiceError["status"], message: string) {
		super(status, message);
		this.name = "ReportServiceError";
	}
}

/**
 * Flags a report that a Goal filter leaves empty only because Include Spend
 * from Goal is off.
 */
function spendFromGoalHint<Report>(
	filter: ReportFilter,
	report: Report,
	isEmpty: (report: Report) => boolean,
	compute: (filter: ReportFilter) => Report,
): { spendFromGoalHidden?: true } {
	return filter.namesGoals &&
		!filter.includeSpendFromGoal &&
		isEmpty(report) &&
		!isEmpty(compute({ ...filter, includeSpendFromGoal: true }))
		? { spendFromGoalHidden: true }
		: {};
}

/**
 * The entry point for Reports: resolves the period to dates, checks the filters
 * and hands each report to its module under `./reports/`.
 */
export class ReportService {
	private db: Db;
	private readonly resolvers: InvestmentValuationResolvers;
	private readonly fxRates: FxRateRefresher;
	private readonly now: () => Date;

	constructor(
		db: Db,
		resolvers: InvestmentValuationResolvers = createInvestmentValuationResolvers(
			db,
		),
		fxRates: FxRateRefresher = createFxRateService(db),
		now: () => Date = () => new Date(),
	) {
		this.db = db;
		this.resolvers = resolvers;
		this.fxRates = fxRates;
		this.now = now;
	}

	/**
	 * Every report takes a `comparison`: the earlier period its headline figures
	 * are compared with, or none when left out.
	 */
	getSpendingBreakdown(
		budgetId: string,
		period: ReportPeriod,
		filters: ReportFilters = NO_REPORT_FILTERS,
		comparison?: ReportComparisonKind,
	): SpendingBreakdownReport {
		const range = this.resolveRange(budgetId, period);
		const filter = loadReportFilter(this.db, budgetId, filters);
		const compute = (over: ReportDateRange, using = filter) =>
			computeSpendingBreakdown(this.db, budgetId, over, using);
		const report = compute(range);
		return {
			...report,
			...spendFromGoalHint(
				filter,
				report,
				({ items }) => items.length === 0,
				(using) => compute(range, using),
			),
			comparison: this.compare(budgetId, period, range, comparison, (over) => ({
				total: compute(over).total,
			})),
		};
	}

	getSpendingTrends(
		budgetId: string,
		period: ReportPeriod,
		filters: ReportFilters = NO_REPORT_FILTERS,
		comparison?: ReportComparisonKind,
	): SpendingTrendsReport {
		const range = this.resolveRange(budgetId, period);
		const filter = loadReportFilter(this.db, budgetId, filters);
		const compute = (over: ReportDateRange, using = filter) =>
			computeSpendingTrends(this.db, budgetId, over, using);
		const report = compute(range);
		return {
			...report,
			...spendFromGoalHint(
				filter,
				report,
				({ groups }) => groups.length === 0,
				(using) => compute(range, using),
			),
			comparison: this.compare(budgetId, period, range, comparison, (over) => ({
				total: spendingTrendsTotal(compute(over)),
			})),
		};
	}

	getIncomeExpense(
		budgetId: string,
		period: ReportPeriod,
		filters: ReportFilters = NO_REPORT_FILTERS,
		grouping: ReportGroupingMode = DEFAULT_REPORT_GROUPING,
		comparison?: ReportComparisonKind,
	): IncomeExpenseReport {
		const range = this.resolveRange(budgetId, period);
		const filter = loadReportFilter(this.db, budgetId, filters);
		const today = this.today(budgetId);
		const compute = (over: ReportDateRange, using = filter) =>
			computeIncomeExpense(this.db, budgetId, over, using, grouping, today);
		const report = compute(range);
		return {
			...report,
			...spendFromGoalHint(
				filter,
				report,
				({ incomeRows, expenseGroups, uncategorizedExpenses }) =>
					incomeRows.length === 0 &&
					expenseGroups.length === 0 &&
					uncategorizedExpenses === null,
				(using) => compute(range, using),
			),
			comparison: this.compare(
				budgetId,
				period,
				range,
				comparison,
				(over) => compute(over).total,
			),
		};
	}

	getCashFlow(
		budgetId: string,
		period: ReportPeriod,
		filters: ReportFilters = NO_REPORT_FILTERS,
		grouping: CashFlowGrouping = DEFAULT_CASH_FLOW_GROUPING,
		comparison?: ReportComparisonKind,
	): CashFlowReport {
		const range = this.resolveRange(budgetId, period);
		requireModeAllows(
			this.db,
			budgetId,
			(mode) => cashFlowGroupingModeRefusal(grouping, mode),
			{ createError: (message, status) => new ServiceError(status, message) },
		);
		const filter = loadReportFilter(this.db, budgetId, filters);
		const compute = (over: ReportDateRange, using = filter) =>
			computeCashFlow(this.db, budgetId, over, using, grouping);
		const report = compute(range);
		return {
			...report,
			...spendFromGoalHint(
				filter,
				report,
				({ totalFlow }) => totalFlow === 0,
				(using) => compute(range, using),
			),
			excludedCounts: countCashFlowExclusions(
				this.db,
				budgetId,
				range,
				filter,
				this.now(),
			),
			comparison: this.compare(budgetId, period, range, comparison, (over) => {
				const { totalIncome, totalExpenses } = compute(over);
				return {
					income: totalIncome,
					expenses: totalExpenses,
					net: totalIncome - totalExpenses,
				};
			}),
		};
	}

	/** The ledger lines behind one figure of a report with this period and filters. */
	getDrillDown(
		budgetId: string,
		period: ReportPeriod,
		filters: ReportFilters,
		query: ReportDrillDownQuery,
	): ReportDrillDown {
		const range = this.resolveRange(budgetId, period);
		const filter = loadReportFilter(this.db, budgetId, filters);
		const targetFilter = loadReportFilter(
			this.db,
			budgetId,
			query.target.filters,
		);
		return computeDrillDown(
			this.db,
			budgetId,
			range,
			filter,
			targetFilter,
			query,
			this.today(budgetId),
		);
	}

	/**
	 * Net worth at each completed month-end, then today when the period includes
	 * it, after caching today's FX rates for foreign Holdings.
	 */
	async getNetWorth(
		budgetId: string,
		period: ReportPeriod,
		filters: ReportFilters = NO_REPORT_FILTERS,
		comparison?: ReportComparisonKind,
	): Promise<NetWorthReport> {
		const range = this.resolveRange(budgetId, period);
		const filter = loadReportFilter(this.db, budgetId, filters);
		const today = this.today(budgetId);
		await this.fxRates.refreshBudgetRates(budgetId);
		return {
			...computeNetWorth(
				this.db,
				this.resolvers,
				budgetId,
				range,
				filter,
				today,
			),
			// Net Worth compares the balances at the end of each period.
			comparison: this.compare(
				budgetId,
				period,
				range,
				comparison,
				({ endDate }) =>
					computeBalanceTotals(
						this.db,
						this.resolvers,
						budgetId,
						endDate,
						filter,
						today,
					),
			),
		};
	}

	/**
	 * Net worth at every month-end from `startMonth` to `endMonth`, for
	 * `/api/v1`: the current month and later ones count with the balances dated
	 * by their end, and there is no Today point.
	 */
	async getMonthEndNetWorth(
		budgetId: string,
		startMonth: Month,
		endMonth: Month,
	): Promise<NetWorthReport> {
		const range = this.resolveRange(
			budgetId,
			monthsReportPeriod(startMonth, endMonth),
		);
		const filter = loadReportFilter(this.db, budgetId, NO_REPORT_FILTERS);
		await this.fxRates.refreshBudgetRates(budgetId);
		return computeNetWorth(
			this.db,
			this.resolvers,
			budgetId,
			range,
			filter,
			null,
		);
	}

	private compare<Figure extends string>(
		budgetId: string,
		period: ReportPeriod,
		range: ReportDateRange,
		kind: ReportComparisonKind | undefined,
		figuresFor: (range: ReportDateRange) => Record<Figure, Minor>,
	): ReportComparison<Figure> | undefined {
		if (kind === undefined) return undefined;
		// All Time has no earlier period, however far back an offset may reach.
		if (period.kind === "relative" && period.preset === "all_time") {
			return { status: "no_earlier_data" };
		}
		const windows = reportComparisonWindows(kind, range, {
			today: this.today(budgetId),
			earliestDay: this.earliestDay(budgetId),
		});
		return compareReportFigures(windows, figuresFor);
	}

	/** The current day in the Budget's timezone. */
	private today(budgetId: string): Day {
		const { timezone } = requireBudget(this.db, budgetId);
		return getTodayInTimezone(timezone, this.now());
	}

	/**
	 * The dates to report on. Only fixed dates are checked against the range cap:
	 * All Time may be longer, because its start comes from the ledger.
	 */
	private resolveRange(
		budgetId: string,
		period: ReportPeriod,
	): ReportDateRange {
		if (period.kind === "fixed") {
			const error = reportDateRangeError(period.startDate, period.endDate);
			if (error) throw new ReportServiceError(400, error);
		}
		return resolveReportPeriod(period, {
			today: this.today(budgetId),
			earliestDay:
				period.kind === "relative" && period.preset === "all_time"
					? this.earliestDay(budgetId)
					: null,
		});
	}

	/** The day of the Budget's first ledger entry or Account Balance Snapshot. */
	private earliestDay(budgetId: string): Day | null {
		const entry = this.db
			.select({ day: min(transaction.date) })
			.from(transaction)
			.innerJoin(
				financialAccount,
				eq(transaction.accountId, financialAccount.id),
			)
			.where(eq(financialAccount.budgetId, budgetId))
			.get();
		const snapshot = this.db
			.select({ day: min(accountBalanceSnapshot.date) })
			.from(accountBalanceSnapshot)
			.innerJoin(
				financialAccount,
				eq(accountBalanceSnapshot.accountId, financialAccount.id),
			)
			.where(eq(financialAccount.budgetId, budgetId))
			.get();
		const days = [entry?.day, snapshot?.day].filter((day) => day != null);
		return days.sort().at(0) ?? null;
	}
}

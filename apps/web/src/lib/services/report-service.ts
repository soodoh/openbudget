import { eq, min } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "@/db/schema";
import {
	accountBalanceSnapshot,
	financialAccount,
	transaction,
} from "@/db/schema";
import type { Day, Month } from "@/lib/contracts/common";
import type {
	IncomeExpenseReport,
	NetWorthReport,
	SpendingBreakdownReport,
	SpendingTrendsReport,
} from "@/lib/contracts/planning";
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
import { requireBudget, ServiceError } from "./payee-service";
import {
	computeDrillDown,
	type ReportDrillDownQuery,
} from "./reports/drill-down";
import { computeIncomeExpense } from "./reports/income-expense";
import { computeNetWorth } from "./reports/net-worth";
import { loadReportFilter } from "./reports/report-filter";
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

	getSpendingBreakdown(
		budgetId: string,
		period: ReportPeriod,
		filters: ReportFilters = NO_REPORT_FILTERS,
	): SpendingBreakdownReport {
		const range = this.resolveRange(budgetId, period);
		const filter = loadReportFilter(this.db, budgetId, filters);
		return computeSpendingBreakdown(this.db, budgetId, range, filter);
	}

	getSpendingTrends(
		budgetId: string,
		period: ReportPeriod,
		filters: ReportFilters = NO_REPORT_FILTERS,
	): SpendingTrendsReport {
		const range = this.resolveRange(budgetId, period);
		const filter = loadReportFilter(this.db, budgetId, filters);
		return computeSpendingTrends(this.db, budgetId, range, filter);
	}

	getIncomeExpense(
		budgetId: string,
		period: ReportPeriod,
		filters: ReportFilters = NO_REPORT_FILTERS,
		grouping: ReportGroupingMode = DEFAULT_REPORT_GROUPING,
	): IncomeExpenseReport {
		const range = this.resolveRange(budgetId, period);
		const filter = loadReportFilter(this.db, budgetId, filters);
		return computeIncomeExpense(
			this.db,
			budgetId,
			range,
			filter,
			grouping,
			this.today(budgetId),
		);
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
	): Promise<NetWorthReport> {
		const range = this.resolveRange(budgetId, period);
		const filter = loadReportFilter(this.db, budgetId, filters);
		const today = this.today(budgetId);
		await this.fxRates.refreshBudgetRates(budgetId);
		return computeNetWorth(
			this.db,
			this.resolvers,
			budgetId,
			range,
			filter,
			today,
		);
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

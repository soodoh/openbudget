import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "@/db/schema";
import {
	exceedsReportRangeCap,
	MAX_REPORT_MONTHS,
	type Month,
} from "@/lib/contracts/common";
import type {
	IncomeExpenseReport,
	NetWorthReport,
	SpendingBreakdownReport,
} from "@/lib/contracts/planning";
import type { InvestmentValuationResolvers } from "@/lib/investments/resolvers";
import { createInvestmentValuationResolvers } from "@/lib/market-data/fx-cache";
import type { FxRateRefresher } from "@/lib/market-data/fx-rate-service";
import { createFxRateService } from "@/lib/market-data/fx-runtime";
import { validateMonthRange } from "./ledger-line-items";
import { ServiceError } from "./payee-service";
import { computeIncomeExpense } from "./reports/income-expense";
import { computeNetWorth } from "./reports/net-worth";
import { computeSpendingBreakdown } from "./reports/spending-breakdown";

type Db = BunSQLiteDatabase<typeof schema>;

export class ReportServiceError extends ServiceError {
	constructor(status: ServiceError["status"], message: string) {
		super(status, message);
		this.name = "ReportServiceError";
	}
}

function validateReportRange(startMonth: Month, endMonth: Month): void {
	validateMonthRange(
		startMonth,
		endMonth,
		(status, message) => new ReportServiceError(status, message),
	);
	if (exceedsReportRangeCap(startMonth, endMonth)) {
		throw new ReportServiceError(
			400,
			`Range must be ${MAX_REPORT_MONTHS} months or fewer`,
		);
	}
}

/**
 * The entry point for Reports: validates the range and hands each report to its
 * module under `./reports/`.
 */
export class ReportService {
	private db: Db;
	private readonly resolvers: InvestmentValuationResolvers;
	private readonly fxRates: FxRateRefresher;

	constructor(
		db: Db,
		resolvers: InvestmentValuationResolvers = createInvestmentValuationResolvers(
			db,
		),
		fxRates: FxRateRefresher = createFxRateService(db),
	) {
		this.db = db;
		this.resolvers = resolvers;
		this.fxRates = fxRates;
	}

	getSpendingBreakdown(
		budgetId: string,
		startMonth: Month,
		endMonth: Month,
	): SpendingBreakdownReport {
		validateReportRange(startMonth, endMonth);
		return computeSpendingBreakdown(this.db, budgetId, startMonth, endMonth);
	}

	getIncomeExpense(
		budgetId: string,
		startMonth: Month,
		endMonth: Month,
	): IncomeExpenseReport {
		validateReportRange(startMonth, endMonth);
		return computeIncomeExpense(this.db, budgetId, startMonth, endMonth);
	}

	/** Net worth by month, after caching today's FX rates for foreign Holdings. */
	async getNetWorth(
		budgetId: string,
		startMonth: Month,
		endMonth: Month,
	): Promise<NetWorthReport> {
		validateReportRange(startMonth, endMonth);
		await this.fxRates.refreshBudgetRates(budgetId);
		return computeNetWorth(
			this.db,
			this.resolvers,
			budgetId,
			startMonth,
			endMonth,
		);
	}
}

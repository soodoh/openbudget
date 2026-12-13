import type { Month } from "../contracts/common";
import type { TransactionListFilter } from "../contracts/ledger";
import { AccountService } from "./account-service";
import { BudgetGridService } from "./budget-grid-service";
import { ForecastPlanningService } from "./forecast-planning-service";
import { LoanService } from "./loan-service";
import type { LedgerDb } from "./payee-service";
import { RecurringService } from "./recurring-service";
import { ScheduledTransactionService } from "./scheduled-transaction-service";
import { TransactionService } from "./transaction-service";

export class BudgetLoadService {
	private readonly schedules: ScheduledTransactionService;
	private readonly loans: LoanService;

	constructor(private readonly db: LedgerDb) {
		this.schedules = new ScheduledTransactionService(db);
		this.loans = new LoanService(db);
	}

	private catchUpAll(budgetId: string) {
		this.schedules.catchUp(budgetId);
		this.loans.catchUpMonthlyInterest(budgetId);
	}

	loadGrid(budgetId: string, month: Month) {
		this.catchUpAll(budgetId);
		return new BudgetGridService(this.db).getGridData(budgetId, month);
	}

	loadForecastMonth(budgetId: string, month: Month) {
		this.catchUpAll(budgetId);
		return new ForecastPlanningService(this.db).getMonth(budgetId, month);
	}

	loadForecastCalendar(budgetId: string, year: number) {
		this.catchUpAll(budgetId);
		return new ForecastPlanningService(this.db).getYearlyCalendar(
			budgetId,
			year,
		);
	}

	loadTransactions(budgetId: string, filter: TransactionListFilter) {
		this.catchUpAll(budgetId);
		return new TransactionService(this.db).list(budgetId, filter);
	}

	loadSchedules(budgetId: string) {
		this.catchUpAll(budgetId);
		return this.schedules.list(budgetId);
	}

	loadRecurringMonth(budgetId: string, month: Month) {
		// The Recurring page itself never writes, but like every other load it
		// first runs the catch-up, which may auto-post due occurrences.
		this.catchUpAll(budgetId);
		return new RecurringService(this.db).getMonth(budgetId, month);
	}

	loadAccounts(budgetId: string) {
		this.catchUpAll(budgetId);
		return new AccountService(this.db).list(budgetId);
	}

	loadLoans(budgetId: string) {
		this.catchUpAll(budgetId);
		return this.loans.getOverview(budgetId);
	}
}

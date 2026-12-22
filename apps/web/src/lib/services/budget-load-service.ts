import type { Month } from "../contracts/common";
import type { TransactionListFilter } from "../contracts/ledger";
import { AccountService } from "./account-service";
import { BudgetGridService } from "./budget-grid-service";
import { catchUpDuePostings } from "./due-postings";
import { ForecastPlanningService } from "./forecast-planning-service";
import { GoalService } from "./goal-service";
import type { LedgerDb } from "./payee-service";
import { RecurringDetectionService } from "./recurring-detection-service";
import { RecurringService } from "./recurring-service";
import { ScheduledTransactionService } from "./scheduled-transaction-service";
import { TransactionService } from "./transaction-service";

export class BudgetLoadService {
	constructor(private readonly db: LedgerDb) {}

	loadGrid(budgetId: string, month: Month) {
		catchUpDuePostings(this.db, budgetId);
		return new BudgetGridService(this.db).getGridData(budgetId, month);
	}

	loadForecastMonth(budgetId: string, month: Month) {
		catchUpDuePostings(this.db, budgetId);
		return new ForecastPlanningService(this.db).getMonth(budgetId, month);
	}

	loadForecastStructure(budgetId: string, month?: Month) {
		catchUpDuePostings(this.db, budgetId);
		return new ForecastPlanningService(this.db).getStructure(budgetId, month);
	}

	loadForecastCalendar(budgetId: string, year: number) {
		catchUpDuePostings(this.db, budgetId);
		return new ForecastPlanningService(this.db).getYearlyCalendar(
			budgetId,
			year,
		);
	}

	loadTransactions(budgetId: string, filter: TransactionListFilter) {
		catchUpDuePostings(this.db, budgetId);
		return new TransactionService(this.db).list(budgetId, filter);
	}

	loadSchedules(budgetId: string) {
		catchUpDuePostings(this.db, budgetId);
		return new ScheduledTransactionService(this.db).list(budgetId);
	}

	loadRecurringMonth(budgetId: string, month: Month) {
		// The Recurring page itself never writes, but like every other load it
		// first runs the catch-up, which may auto-post due occurrences.
		catchUpDuePostings(this.db, budgetId);
		return new RecurringService(this.db).getMonth(budgetId, month);
	}

	loadScheduleHistory(budgetId: string, scheduleId: string) {
		catchUpDuePostings(this.db, budgetId);
		return new RecurringService(this.db).getScheduleHistory(
			budgetId,
			scheduleId,
		);
	}

	loadDetectedRecurring(budgetId: string) {
		// The catch-up first, so newly auto-posted rows count as scheduled.
		catchUpDuePostings(this.db, budgetId);
		return new RecurringDetectionService(this.db).detect(budgetId);
	}

	loadAccounts(budgetId: string) {
		catchUpDuePostings(this.db, budgetId);
		return new AccountService(this.db).loadAll(budgetId);
	}

	loadGoals(budgetId: string, options: { includeArchived?: boolean }) {
		// Fund Allocations read live working balances, which the catch-up changes.
		catchUpDuePostings(this.db, budgetId);
		return new GoalService(this.db).loadAll(budgetId, options);
	}

	loadGoal(budgetId: string, goalId: string) {
		catchUpDuePostings(this.db, budgetId);
		return new GoalService(this.db).load(budgetId, goalId);
	}
}

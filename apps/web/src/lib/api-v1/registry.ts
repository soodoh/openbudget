import type { ApiV1Endpoint } from "./endpoint";
import {
	createAccount,
	listAccounts,
	updateAccount,
	upsertBalanceSnapshot,
} from "./endpoints/accounts";
import { getBudget, listBudgets } from "./endpoints/budgets";
import { createGoal, listGoals, updateGoal } from "./endpoints/goals";
import { getMonth, updateMonth } from "./endpoints/months";
import {
	getIncomeExpenseReport,
	getNetWorthReport,
	getSpendingReport,
} from "./endpoints/reports";
import {
	createScheduledTransaction,
	deleteScheduledTransaction,
	getScheduledTransaction,
	listScheduledTransactions,
	updateScheduledTransaction,
} from "./endpoints/scheduled-transactions";
import { createTarget, listTargets, updateTarget } from "./endpoints/targets";
import {
	createTransaction,
	deleteTransaction,
	getTransaction,
	listTransactions,
	updateTransaction,
} from "./endpoints/transactions";
import { getUser } from "./endpoints/user";

/**
 * Every `/api/v1` operation. Adding an endpoint here routes it, applies the
 * token guards and lists it in `/api/v1/openapi.json`.
 *
 * Never register Personal Access Token management, Budget member, invite or
 * ownership management, Budget deletion, or Bank Connection and
 * `MarketDataProvider` credentials (ADR-0008): those stay session-only.
 */
export const API_V1_ENDPOINTS: readonly ApiV1Endpoint[] = [
	getUser,
	listBudgets,
	getBudget,
	listAccounts,
	createAccount,
	updateAccount,
	upsertBalanceSnapshot,
	listTransactions,
	getTransaction,
	createTransaction,
	updateTransaction,
	deleteTransaction,
	getMonth,
	updateMonth,
	listTargets,
	createTarget,
	updateTarget,
	listGoals,
	createGoal,
	updateGoal,
	listScheduledTransactions,
	getScheduledTransaction,
	createScheduledTransaction,
	updateScheduledTransaction,
	deleteScheduledTransaction,
	getSpendingReport,
	getIncomeExpenseReport,
	getNetWorthReport,
];

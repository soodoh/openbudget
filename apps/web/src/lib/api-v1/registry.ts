import type { ApiV1Endpoint } from "./endpoint";
import {
	createAccount,
	listAccounts,
	updateAccount,
	upsertBalanceSnapshot,
} from "./endpoints/accounts";
import { getBudget, listBudgets } from "./endpoints/budgets";
import { getCashFlowReport } from "./endpoints/cash-flow-report";
import {
	createCategory,
	createCategoryGroup,
	listCategories,
	listCategoryGroups,
	updateCategory,
	updateCategoryGroup,
} from "./endpoints/categories";
import { createGoal, listGoals, updateGoal } from "./endpoints/goals";
import { getMonth, updateMonth } from "./endpoints/months";
import { createPayee, listPayees, updatePayee } from "./endpoints/payees";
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
import { createTag, listTags, updateTag } from "./endpoints/tags";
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
	listCategoryGroups,
	createCategoryGroup,
	updateCategoryGroup,
	listCategories,
	createCategory,
	updateCategory,
	listPayees,
	createPayee,
	updatePayee,
	listTags,
	createTag,
	updateTag,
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
	getCashFlowReport,
];

import type { QueryClient } from "@tanstack/react-query";
import type { FreshStartReviewStepId } from "./budget";
import type { CashFlowGrouping } from "./cash-flow";
import type { Month } from "./common";
import type { TransactionListFilter } from "./ledger";
import type { ReportComparisonKind } from "./report-comparison";
import type { ReportDrillDownTargetInput } from "./report-drill-down";
import type { ReportFilters } from "./report-filters";
import type { ReportGroupingMode } from "./report-grouping";
import type { ReportPeriod } from "./report-period";

const budgetGrids = (budgetId: string) => ["budget-grid", budgetId] as const;
const forecast = (budgetId: string) => ["forecast", budgetId] as const;
const transactions = (budgetId: string) => ["transactions", budgetId] as const;
const reports = (budgetId: string) => ["reports", budgetId] as const;
const recurring = (budgetId: string) => ["recurring", budgetId] as const;
const dashboards = (budgetId: string) => ["dashboard", budgetId] as const;
const transactionRules = (budgetId: string) =>
	["transaction-rules", budgetId] as const;
const goals = (budgetId: string) => ["goals", budgetId] as const;
const investments = (budgetId: string) => ["investments", budgetId] as const;

export const queryKeys = {
	budgets: () => ["budgets"] as const,
	/** The signed-in user's Personal Access Tokens (Account Settings). */
	personalAccessTokens: () => ["personal-access-tokens"] as const,
	/** The signed-in member's own Member Avatar settings. */
	myAvatar: () => ["my-avatar"] as const,
	/** Read-before-confirm data for one Fresh Start review step. */
	freshStartReview: (
		budgetId: string,
		step: FreshStartReviewStepId,
		startMonth?: Month,
	) =>
		startMonth === undefined
			? (["fresh-start-review", budgetId, step] as const)
			: (["fresh-start-review", budgetId, step, startMonth] as const),
	budgetGrids,
	budgetGrid: (budgetId: string, month: Month) =>
		[...budgetGrids(budgetId), month] as const,
	forecast,
	forecastMonth: (budgetId: string, month: Month) =>
		[...forecast(budgetId), "month", month] as const,
	forecastCalendar: (budgetId: string, year: number) =>
		[...forecast(budgetId), "calendar", year] as const,
	forecastStructure: (budgetId: string, month?: Month) =>
		month === undefined
			? ([...forecast(budgetId), "structure"] as const)
			: ([...forecast(budgetId), "structure", month] as const),
	recentMoves: (budgetId: string, categoryId?: string) =>
		categoryId === undefined
			? (["recent-moves", budgetId] as const)
			: (["recent-moves", budgetId, categoryId] as const),
	accounts: (budgetId: string) => ["accounts", budgetId] as const,
	investments,
	investmentPortfolio: (budgetId: string) =>
		[...investments(budgetId), "portfolio"] as const,
	investmentAccount: (budgetId: string, accountId: string) =>
		[...investments(budgetId), "account", accountId] as const,
	investmentTransactions: (budgetId: string, accountId: string) =>
		[...investments(budgetId), "transactions", accountId] as const,
	marketData: (budgetId: string) => ["market-data", budgetId] as const,
	bankSync: (budgetId: string) => ["bank-sync", budgetId] as const,
	/** Nested under `bankSync` so a sync refreshes the Pending section too. */
	pendingTransactions: (budgetId: string) =>
		["bank-sync", budgetId, "pending"] as const,
	starredAccounts: (userId: string, budgetId: string) =>
		["starred-accounts", userId, budgetId] as const,
	dashboards,
	dashboard: (userId: string, budgetId: string) =>
		[...dashboards(budgetId), userId] as const,
	dashboardPreferences: (userId: string, budgetId: string) =>
		["dashboard-preferences", userId, budgetId] as const,
	accountSnapshots: (budgetId: string, accountId?: string) =>
		accountId === undefined
			? (["account-snapshots", budgetId] as const)
			: (["account-snapshots", budgetId, accountId] as const),
	payees: (budgetId: string) => ["payees", budgetId] as const,
	/** Settings > Payees catalog; nested under `payees` so it shares invalidation. */
	payeeCatalog: (budgetId: string) =>
		["payees", budgetId, { include: "references" }] as const,
	tags: (budgetId: string) => ["tags", budgetId] as const,
	/** One transaction's Attachments; Attachment writes also refresh the Register's rows. */
	transactionAttachments: (budgetId: string, transactionId: string) =>
		["transaction-attachments", budgetId, transactionId] as const,
	transactions,
	transactionList: (budgetId: string, filter: TransactionListFilter = {}) =>
		[...transactions(budgetId), filter] as const,
	targets: (budgetId: string) => ["targets", budgetId] as const,
	goals,
	focusedViews: (budgetId: string) => ["focused-views", budgetId] as const,
	savedReports: (budgetId: string) => ["saved-reports", budgetId] as const,
	scheduledTransactions: (budgetId: string) =>
		["scheduled-transactions", budgetId] as const,
	recurring,
	recurringMonth: (budgetId: string, month: Month) =>
		[...recurring(budgetId), month] as const,
	/** Nested under `recurring` so ledger and schedule edits refresh it. */
	recurringDetected: (budgetId: string) =>
		[...recurring(budgetId), "detected"] as const,
	/** Nested under `recurring` so ledger edits refresh the Link picker too. */
	recurringLinkCandidates: (
		budgetId: string,
		scheduleId: string,
		occurrenceDate: string,
	) =>
		[
			...recurring(budgetId),
			"link-candidates",
			scheduleId,
			occurrenceDate,
		] as const,
	/** Nested under `recurring` so schedule and ledger edits refresh it too. */
	recurringScheduleHistory: (budgetId: string, scheduleId: string) =>
		[...recurring(budgetId), "history", scheduleId] as const,
	importMappings: (budgetId: string) => ["import-mappings", budgetId] as const,
	reports,
	spendingBreakdown: (
		budgetId: string,
		period: ReportPeriod,
		filters: ReportFilters,
		comparison?: ReportComparisonKind,
	) =>
		[
			...reports(budgetId),
			"spending-breakdown",
			period,
			filters,
			comparison,
		] as const,
	spendingTrends: (
		budgetId: string,
		period: ReportPeriod,
		filters: ReportFilters,
		comparison?: ReportComparisonKind,
	) =>
		[
			...reports(budgetId),
			"spending-trends",
			period,
			filters,
			comparison,
		] as const,
	/** The view options come last, so the keys of one report differ only there. */
	incomeExpense: (
		budgetId: string,
		period: ReportPeriod,
		filters: ReportFilters,
		grouping: ReportGroupingMode,
		comparison?: ReportComparisonKind,
	) =>
		[
			...reports(budgetId),
			"income-expense",
			period,
			filters,
			{ grouping, comparison },
		] as const,
	cashFlow: (
		budgetId: string,
		period: ReportPeriod,
		filters: ReportFilters,
		grouping: CashFlowGrouping,
		comparison?: ReportComparisonKind,
	) =>
		[
			...reports(budgetId),
			"cash-flow",
			period,
			filters,
			{ grouping, comparison },
		] as const,
	netWorth: (
		budgetId: string,
		period: ReportPeriod,
		filters: ReportFilters,
		comparison?: ReportComparisonKind,
	) =>
		[...reports(budgetId), "net-worth", period, filters, comparison] as const,
	/** `search` comes last, so the keys of one figure differ only there. */
	reportDrillDown: (
		budgetId: string,
		period: ReportPeriod,
		filters: ReportFilters,
		target: ReportDrillDownTargetInput | null,
		search: string,
	) =>
		[
			...reports(budgetId),
			"drill-down",
			period,
			filters,
			target,
			search,
		] as const,
	members: (budgetId: string) => ["budget-members", budgetId] as const,
	/** Nested under `transactions` so every ledger write refreshes the badge. */
	reviewQueueSummary: (budgetId: string) =>
		[...transactions(budgetId), "review-queue-summary"] as const,
	invites: (budgetId: string) => ["budget-invites", budgetId] as const,
	transactionRules,
	/** Nested under `transactionRules` so rule writes refresh the counts too. */
	transactionRuleMatches: (budgetId: string) =>
		[...transactionRules(budgetId), "matches"] as const,
	/** Every rule editor preview; ledger edits and rule writes refresh them. */
	transactionRulePreviews: (budgetId: string) =>
		[...transactionRules(budgetId), "preview"] as const,
	transactionRulePreview: (budgetId: string, input: unknown) =>
		[...transactionRules(budgetId), "preview", input] as const,
	/** Counts for a retroactive apply of one rule, or all rules (`null`). */
	transactionRuleApplyPreview: (budgetId: string, ruleId: string | null) =>
		[...transactionRules(budgetId), "apply-preview", ruleId] as const,
	/** Every Transaction X-Ray; ledger edits and rule writes refresh them. */
	transactionRuleXRays: (budgetId: string) =>
		[...transactionRules(budgetId), "xray"] as const,
	transactionRuleXRay: (budgetId: string, input: unknown) =>
		[...transactionRules(budgetId), "xray", input] as const,
};

export async function invalidateBudgetFinancialQueries(
	queryClient: QueryClient,
	budgetId: string,
): Promise<void> {
	const keys = [
		queryKeys.budgetGrids(budgetId),
		queryKeys.forecast(budgetId),
		queryKeys.dashboards(budgetId),
		queryKeys.accounts(budgetId),
		queryKeys.investments(budgetId),
		queryKeys.accountSnapshots(budgetId),
		queryKeys.payees(budgetId),
		queryKeys.tags(budgetId),
		queryKeys.transactions(budgetId),
		queryKeys.targets(budgetId),
		queryKeys.goals(budgetId),
		queryKeys.scheduledTransactions(budgetId),
		queryKeys.recurring(budgetId),
		queryKeys.reports(budgetId),
		// Matches counts dry-run the rules over the ledger.
		queryKeys.transactionRuleMatches(budgetId),
		queryKeys.transactionRulePreviews(budgetId),
		queryKeys.transactionRuleXRays(budgetId),
	];
	await Promise.all(
		keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
	);
}

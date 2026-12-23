import { Link } from "@tanstack/react-router";
import {
	AlertCircle,
	ArrowLeftRight,
	Check,
	CheckCircle2,
	ChevronDown,
	ChevronRight,
	Circle,
	Eye,
	EyeOff,
	FilePlus,
	Lock,
	MessageSquare,
	Paperclip,
	Pencil,
	Plus,
	Scale,
	Settings2,
	Split,
	Trash2,
	Upload,
} from "lucide-react";
import { Fragment, useMemo, useState } from "react";
import { GoalLinkBadge } from "@/components/goals/goal-link-controls";
import {
	groupByMemberAttribution,
	MemberAttributionBadge,
	MemberAttributionGroupHeading,
} from "@/components/member-attribution-controls";
import { BankSyncBadges } from "@/components/register/bank-sync-badges";
import { NeedsReviewBadge } from "@/components/review/needs-review-badge";
import {
	MakeRuleButton,
	QuickRuleComposer,
} from "@/components/rules/quick-rule-composer";
import {
	type QuickRuleSource,
	quickRuleSource,
} from "@/components/rules/quick-rule-draft";
import { TagPicker } from "@/components/tags/tag-picker";
import { TagPillList } from "@/components/tags/tag-pill";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import { showsAttribution } from "@/lib/budget-groups";
import {
	ACCOUNT_TYPE_LABELS,
	accountClassificationLabel,
	type BudgetMode,
	formatHiddenTransactionsChipLabel,
	isInvestmentAccountType,
	isLoanAccountType,
	isTrackingAccountType,
	type Minor,
	REVIEW_STATUS_LABELS,
	type ReviewStatus,
	TRANSACTION_HIDDEN_BADGE_LABELS,
	TRANSACTION_HIDE_ACTION_LABELS,
	TRANSACTION_UNHIDE_ACTION_LABELS,
	UNCATEGORIZED_TRANSACTION_LABELS,
} from "@/lib/contracts/common";
import { isHoldingsValuedAccount } from "@/lib/contracts/investments";
import type {
	ConfirmedSplitRemoval,
	TransactionDto,
	TransactionListFilter,
} from "@/lib/contracts/ledger";
import {
	AMOUNT_MASK,
	useAmountEditsLocked,
	useFormatAmount,
	useHideAmounts,
} from "@/lib/hide-amounts";
import { useAccounts } from "@/lib/hooks/use-accounts";
import { useBudgetGrid } from "@/lib/hooks/use-budget-grid";
import { useBudgets } from "@/lib/hooks/use-budgets";
import { useGoals } from "@/lib/hooks/use-goals";
import { useTags } from "@/lib/hooks/use-tags";
import {
	mergeTransactionPages,
	useDeleteTransaction,
	useTransactionPages,
	useUpdateTransaction,
} from "@/lib/hooks/use-transactions";
import { cn } from "@/lib/utils";
import { AccountBalanceHistory } from "./account-balance-history";
import { AttachmentsSheet } from "./attachments-sheet";
import { DeleteTransactionsDialog } from "./delete-transactions-dialog";
import { EditAccountDialog } from "./edit-account-dialog";
import { ImportDialog } from "./import-dialog";
import { LoanTermsSummary } from "./loan-terms-summary";
import { PayeeFilterChip } from "./payee-filter-chip";
import { PendingSection } from "./pending-section";
import { ReconcileDialog } from "./reconcile-dialog";
import { getCurrentMonth } from "./register-constants";
import { type RegisterFilterState, RegisterToolbar } from "./register-toolbar";
import { ScheduledSection } from "./scheduled-section";
import { SplitTransferParentLink } from "./split-transfer-parent-link";
import { TrackingAccountNotes } from "./tracking-account-notes";
import { TransactionFormRow } from "./transaction-form-row";

interface TransactionRegisterProps {
	budgetId: string;
	accountId?: string;
	focusedTransactionId?: string;
	/** Shows only rows whose Payee, or any split line's Payee, is this one. */
	payeeId?: string;
	onClearPayeeFilter?: () => void;
	/** Opens the Register with the Needs Review filter active. */
	reviewStatus?: "needs_review";
}

const INITIAL_FILTERS: RegisterFilterState = {
	search: "",
	pill: "all",
	categoryId: "",
	accountId: "",
	startDate: "",
	endDate: "",
	tagIds: [],
	tagFilterMode: "any",
	hasAttachments: false,
	attributedUserId: "",
	groupByAttribution: false,
};

export function TransactionRegister(props: TransactionRegisterProps) {
	return (
		<TransactionRegisterInner
			key={`${props.budgetId}:${props.accountId ?? "all"}:${props.focusedTransactionId ?? ""}:${props.payeeId ?? ""}:${props.reviewStatus ?? ""}`}
			{...props}
		/>
	);
}

function RegisterAmountCells({
	amount,
	currency,
	split = false,
	showZero = false,
}: {
	amount: Minor;
	currency: string;
	split?: boolean;
	showZero?: boolean;
}) {
	const hideAmounts = useHideAmounts();
	const formatAmount = useFormatAmount();
	const cellClass = cn(
		"px-3 text-right font-mono",
		split ? "py-1.5" : "py-2 text-xs whitespace-nowrap",
	);
	if (hideAmounts)
		return (
			<td colSpan={2} className={cellClass}>
				{AMOUNT_MASK}
			</td>
		);
	return (
		<>
			<td className={cellClass}>
				{amount < 0 ? formatAmount(-amount, currency) : null}
			</td>
			<td className={cn(cellClass, "text-emerald-600 dark:text-emerald-400")}>
				{amount > 0 || (showZero && amount === 0)
					? formatAmount(amount, currency)
					: null}
			</td>
		</>
	);
}

function TransactionRegisterInner({
	budgetId,
	accountId,
	focusedTransactionId,
	payeeId,
	onClearPayeeFilter,
	reviewStatus,
}: TransactionRegisterProps) {
	const isAllAccounts = !accountId;
	const currentMonth = useMemo(() => getCurrentMonth(), []);

	const [filters, setFilters] = useState<RegisterFilterState>(() => ({
		...INITIAL_FILTERS,
		pill: reviewStatus ?? INITIAL_FILTERS.pill,
	}));
	const [showAddForm, setShowAddForm] = useState(false);
	const [editingId, setEditingId] = useState<string | null>(null);
	/** The last register edit a Quick Rule can repeat (⚡ Make Rule). */
	const [quickRule, setQuickRule] = useState<QuickRuleSource | null>(null);
	const [quickRuleOpen, setQuickRuleOpen] = useState(false);
	const [expandedSplits, setExpandedSplits] = useState<Set<string>>(
		() => new Set(focusedTransactionId ? [focusedTransactionId] : []),
	);
	const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
	const [rowError, setRowError] = useState<string | null>(null);
	const [rowToDelete, setRowToDelete] = useState<TransactionDto | null>(null);
	/** The row whose Attachments panel is open. */
	const [attachmentsRow, setAttachmentsRow] = useState<TransactionDto | null>(
		null,
	);

	const [editAccountOpen, setEditAccountOpen] = useState(false);
	const [isReconciling, setIsReconciling] = useState(false);
	const [reconcileOpen, setReconcileOpen] = useState(false);
	const [importOpen, setImportOpen] = useState(false);
	const [showHidden, setShowHidden] = useState(false);
	const [activeTab, setActiveTab] = useState<
		"transactions" | "balance-history"
	>("transactions");

	const { data: budgets = [] } = useBudgets();
	const currentBudget = useMemo(
		() => budgets.find((b) => b.id === budgetId),
		[budgets, budgetId],
	);
	const budgetMode: BudgetMode = currentBudget?.mode ?? "zero_based";
	// Member Attribution chrome: Shared Budgets, or a solo Budget that opted in.
	const attributionMembers =
		currentBudget && showsAttribution(currentBudget)
			? currentBudget.members
			: undefined;
	const hasGoals = budgetMode === "forecast";
	const { data: goalsData } = useGoals(budgetId, hasGoals);
	/** Undefined in Zero-Based Mode, which hides every Goal link control. */
	const goals = hasGoals ? (goalsData?.goals ?? []) : undefined;
	const canEdit =
		currentBudget?.role === "owner" || currentBudget?.role === "editor";
	const formatAmount = useFormatAmount();
	const canEditAmounts = !useAmountEditsLocked(!canEdit);
	if (!canEditAmounts) {
		if (showAddForm) setShowAddForm(false);
		if (editingId !== null) setEditingId(null);
		if (isReconciling) setIsReconciling(false);
		if (reconcileOpen) setReconcileOpen(false);
		if (importOpen) setImportOpen(false);
		if (rowToDelete) setRowToDelete(null);
	}
	const effectiveShowHidden = showHidden || isReconciling || reconcileOpen;

	const { data: accounts = [], isLoading: accountsLoading } =
		useAccounts(budgetId);
	const { data: tags = [] } = useTags(budgetId);
	const {
		data: gridData,
		isLoading: gridLoading,
		isError: gridError,
		error: gridErrorObj,
	} = useBudgetGrid(budgetId, currentMonth);

	const currency = gridData?.currency;
	const groups = gridData?.groups ?? [];

	const currentAccount = useMemo(
		() => (accountId ? accounts.find((a) => a.id === accountId) : undefined),
		[accounts, accountId],
	);

	const accountById = useMemo(
		() => new Map(accounts.map((a) => [a.id, a])),
		[accounts],
	);

	const txFilter = useMemo((): TransactionListFilter => {
		if (focusedTransactionId)
			return { accountId, transactionId: focusedTransactionId };
		const f: TransactionListFilter = {};
		const effectiveAccountId = accountId ?? (filters.accountId || undefined);
		if (effectiveAccountId) f.accountId = effectiveAccountId;
		if (payeeId) f.payeeId = payeeId;
		if (filters.categoryId) f.categoryId = filters.categoryId;
		if (filters.startDate) f.startDate = filters.startDate;
		if (filters.endDate) f.endDate = filters.endDate;
		if (filters.search.trim()) f.search = filters.search.trim();

		if (filters.pill === "uncleared") f.cleared = false;
		else if (filters.pill === "needs_review") f.reviewStatus = "needs_review";
		else if (filters.pill === "reconciled") f.reconciled = true;
		if (filters.tagIds.length > 0) {
			f.tagIds = filters.tagIds;
			f.tagFilterMode = filters.tagFilterMode;
		}
		if (filters.hasAttachments) f.hasAttachments = true;
		if (filters.attributedUserId) f.attributedUserId = filters.attributedUserId;
		if (!effectiveShowHidden) f.isHidden = false;

		return f;
	}, [accountId, focusedTransactionId, payeeId, filters, effectiveShowHidden]);

	const {
		data: txPages,
		isLoading: txLoading,
		isError: txError,
		error: txErrorObj,
		hasNextPage,
		isFetchingNextPage,
		fetchNextPage,
	} = useTransactionPages(budgetId, txFilter);

	const updateTransaction = useUpdateTransaction(budgetId);
	const deleteTransaction = useDeleteTransaction(budgetId);

	const visibleTransactions = useMemo(
		() => mergeTransactionPages(txPages?.pages),
		[txPages],
	);

	const hiddenCount = txPages?.pages[0]?.hiddenCount ?? 0;

	const selectableTransactions = useMemo(
		() =>
			canEdit
				? visibleTransactions.filter(
						(tx) => accountById.get(tx.accountId)?.closed === false,
					)
				: [],
		[visibleTransactions, accountById, canEdit],
	);

	const selectedTransactions = useMemo(
		() => selectableTransactions.filter((tx) => selectedIds.has(tx.id)),
		[selectableTransactions, selectedIds],
	);

	const allVisibleSelected =
		selectableTransactions.length > 0 &&
		selectableTransactions.every((tx) => selectedIds.has(tx.id));

	// Balances summary
	const balances = useMemo(() => {
		if (currentAccount) {
			return {
				cleared: currentAccount.clearedBalance,
				uncleared: currentAccount.unclearedBalance,
				working: currentAccount.workingBalance,
			};
		}
		let cleared = 0;
		let uncleared = 0;
		let working = 0;
		for (const acc of accounts) {
			if (acc.closed) continue;
			cleared += acc.clearedBalance;
			uncleared += acc.unclearedBalance;
			working += acc.workingBalance;
		}
		return { cleared, uncleared, working };
	}, [currentAccount, accounts]);

	const openAccountCount = useMemo(
		() => accounts.filter((a) => !a.closed).length,
		[accounts],
	);

	function toggleSelectAll() {
		if (allVisibleSelected) {
			setSelectedIds(new Set());
		} else {
			setSelectedIds(new Set(selectableTransactions.map((t) => t.id)));
		}
	}

	function toggleSelectOne(id: string) {
		setSelectedIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	}

	function toggleExpandSplits(id: string) {
		setExpandedSplits((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	}

	function handleToggleCleared(tx: TransactionDto) {
		if (!canEdit || tx.reconciled) return;
		setRowError(null);
		updateTransaction.mutate(
			{ transactionId: tx.id, cleared: !tx.cleared },
			{
				onError: (err) =>
					setRowError(
						err instanceof Error
							? err.message
							: "Failed to update cleared status",
					),
			},
		);
	}

	function handleSetReviewStatus(tx: TransactionDto, nextStatus: ReviewStatus) {
		if (!canEdit || tx.entryKind !== "normal") return;
		setRowError(null);
		updateTransaction.mutate(
			{ transactionId: tx.id, reviewStatus: nextStatus },
			{
				onError: (err) =>
					setRowError(
						err instanceof Error
							? err.message
							: nextStatus === "reviewed"
								? "Failed to mark transaction as reviewed"
								: "Failed to flag transaction as needs review",
					),
			},
		);
	}

	function handleToggleHidden(tx: TransactionDto) {
		if (!canEdit || tx.entryKind !== "normal") return;
		setRowError(null);
		const nextHidden = !tx.isHidden;
		updateTransaction.mutate(
			{ transactionId: tx.id, isHidden: nextHidden },
			{
				onError: (err) =>
					setRowError(
						err instanceof Error
							? err.message
							: nextHidden
								? "Failed to hide transaction"
								: "Failed to show transaction",
					),
			},
		);
	}

	function handleUpdateRowTags(tx: TransactionDto, nextTagIds: string[]) {
		setRowError(null);
		updateTransaction.mutate(
			{ transactionId: tx.id, tagIds: nextTagIds },
			{
				// A Tag is a Quick Rule field, unlike the Hide and Review toggles.
				onSuccess: (saved) =>
					setQuickRule(canEdit ? quickRuleSource(tx, saved) : null),
				onError: (err) =>
					setRowError(
						err instanceof Error ? err.message : "Failed to update tags",
					),
			},
		);
	}

	function handleDeleteRow(tx: TransactionDto) {
		if (!canEditAmounts || tx.reconciled) return;
		if (tx.splitTransferParent) setRowToDelete(tx);
		else deleteRow(tx.id);
	}

	function deleteRow(
		transactionId: string,
		confirmedSplitRemovals?: ConfirmedSplitRemoval[],
	) {
		if (!canEditAmounts) return;
		setRowError(null);
		deleteTransaction.mutate(
			{ transactionId, confirmedSplitRemovals },
			{
				onSettled: () => setRowToDelete(null),
				onError: (err) =>
					setRowError(
						err instanceof Error ? err.message : "Failed to delete transaction",
					),
			},
		);
	}

	async function handleLoadMore() {
		if (!hasNextPage || isFetchingNextPage) return;
		setRowError(null);
		const result = await fetchNextPage();
		if (result.isError) {
			setRowError(
				result.error instanceof Error
					? result.error.message
					: "Failed to load more transactions",
			);
		}
	}

	if (
		(accountsLoading && accounts.length === 0) ||
		(gridLoading && !currency)
	) {
		return (
			<div className="space-y-4 p-4" data-testid="register-loading">
				<Skeleton className="h-20 w-full" />
				<Skeleton className="h-12 w-full" />
				<Skeleton className="h-64 w-full" />
			</div>
		);
	}

	if (!currency) {
		return (
			<div className="p-4">
				<Alert variant="destructive" data-testid="register-currency-error">
					<AlertCircle className="size-4" />
					<AlertDescription>
						{gridError && gridErrorObj instanceof Error
							? `Failed to load budget currency: ${gridErrorObj.message}`
							: "Unable to load budget currency. Monetary actions are unavailable until budget settings load."}
					</AlertDescription>
				</Alert>
			</div>
		);
	}

	if (!isAllAccounts && !accountsLoading && !currentAccount) {
		return (
			<div className="flex flex-col items-center justify-center gap-3 p-8 text-center">
				<h2 className="text-lg font-semibold">Account not found</h2>
				<p className="text-sm text-muted-foreground">
					This account may have been deleted or does not belong to this budget.
				</p>
				<Button
					variant="outline"
					render={
						<Link to="/budgets/$budgetId/accounts" params={{ budgetId }} />
					}
				>
					Back to All Accounts
				</Button>
			</div>
		);
	}

	const isClosedAccount = Boolean(currentAccount?.closed);
	const isInvestmentAccount = Boolean(
		currentAccount && isInvestmentAccountType(currentAccount.type),
	);
	// A Holdings-mode Investment Account's balance is a live valuation, so there
	// is no ledger statement to reconcile.
	const isHoldingsValued = Boolean(
		currentAccount && isHoldingsValuedAccount(currentAccount),
	);
	// Loan Accounts keep their notes and Balance History beside the ledger too.
	const showsNotesAndHistory = Boolean(
		currentAccount &&
			(isTrackingAccountType(currentAccount.type) ||
				isLoanAccountType(currentAccount.type)),
	);
	const canAddTransaction =
		canEditAmounts && (isAllAccounts ? openAccountCount > 0 : !isClosedAccount);

	const tableColCount = isAllAccounts ? 11 : 10;

	const transactionsSection = (
		<div className="flex flex-col gap-4">
			{currentBudget && (
				<ScheduledSection
					budgetId={budgetId}
					budgetMode={budgetMode}
					accounts={accounts}
					groups={groups}
					tags={tags}
					currency={currency}
					timezone={currentBudget.timezone}
					accountId={accountId}
					payeeId={payeeId}
					readOnly={!canEditAmounts}
				/>
			)}

			<PendingSection
				budgetId={budgetId}
				accountId={accountId}
				currency={currency}
				readOnly={!canEditAmounts}
			/>

			{focusedTransactionId && accountId ? (
				<div className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
					<span>
						{visibleTransactions.some(({ splits }) => splits.length > 0)
							? "Showing parent split"
							: "Showing one transaction"}
					</span>
					<Link
						to="/budgets/$budgetId/accounts/$accountId"
						params={{ budgetId, accountId }}
						search={{}}
						className="text-primary underline"
					>
						Show all transactions in this account
					</Link>
				</div>
			) : (
				<>
					{payeeId && (
						<PayeeFilterChip
							budgetId={budgetId}
							payeeId={payeeId}
							onClear={onClearPayeeFilter}
						/>
					)}
					<RegisterToolbar
						budgetId={budgetId}
						currency={currency}
						budgetMode={budgetMode}
						filters={filters}
						onFiltersChange={setFilters}
						accounts={accounts}
						groups={groups}
						tags={tags}
						attributionMembers={attributionMembers}
						goals={goals}
						showAccountFilter={isAllAccounts}
						selectedTransactions={selectedTransactions}
						onClearSelection={() => setSelectedIds(new Set())}
						readOnly={!canEdit}
					/>
				</>
			)}

			{canEdit && quickRule && (
				<QuickRuleComposer
					key={JSON.stringify(quickRule)}
					budgetId={budgetId}
					currency={currency}
					source={quickRule}
					open={quickRuleOpen}
					onOpenChange={setQuickRuleOpen}
					onSaved={() => {
						setQuickRuleOpen(false);
						setQuickRule(null);
					}}
				/>
			)}

			{attachmentsRow && (
				<AttachmentsSheet
					budgetId={budgetId}
					transaction={attachmentsRow}
					readOnly={!canEdit}
					onClose={() => setAttachmentsRow(null)}
				/>
			)}

			{/* Reconciliation Mode Banner */}
			{canEditAmounts && rowToDelete && (
				<DeleteTransactionsDialog
					budgetId={budgetId}
					currency={currency}
					transactions={[rowToDelete]}
					readOnly={!canEdit}
					pending={deleteTransaction.isPending}
					onCancel={() => setRowToDelete(null)}
					onConfirm={(confirmed) => deleteRow(rowToDelete.id, confirmed)}
				/>
			)}

			{canEditAmounts && isReconciling && currentAccount && (
				<div
					className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm"
					data-testid="reconciliation-banner"
				>
					<div className="space-y-0.5">
						<p className="font-semibold text-foreground">
							Reconciliation mode — {currentAccount.name}
						</p>
						<p className="text-xs text-muted-foreground">
							Verify cleared entries against your statement. Hidden transactions
							are always shown during reconciliation
							{hiddenCount > 0
								? ` (${hiddenCount} hidden currently visible)`
								: ""}
							.
						</p>
					</div>
					<div className="flex items-center gap-2">
						<Button
							type="button"
							size="sm"
							onClick={() => setReconcileOpen(true)}
						>
							<Lock className="size-3.5" />
							Finish Reconciliation
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={() => {
								setReconcileOpen(false);
								setIsReconciling(false);
							}}
						>
							Exit Reconciliation
						</Button>
					</div>
				</div>
			)}

			{/* Persistent Hidden Transactions Chip */}
			{hiddenCount > 0 && !isReconciling && !focusedTransactionId && (
				<div className="flex items-center">
					<Button
						type="button"
						variant={showHidden ? "secondary" : "outline"}
						size="sm"
						aria-pressed={showHidden}
						data-testid="hidden-transactions-chip"
						onClick={() => setShowHidden((prev) => !prev)}
						className="h-7 rounded-full px-3 text-xs"
					>
						{showHidden ? (
							<Eye className="size-3.5" />
						) : (
							<EyeOff className="size-3.5" />
						)}
						{formatHiddenTransactionsChipLabel(
							hiddenCount,
							budgetMode,
							showHidden,
						)}
					</Button>
				</div>
			)}

			{/* Inline Add Transaction Form */}
			{canEditAmounts && showAddForm && (
				<TransactionFormRow
					key={`create:${currency}`}
					budgetId={budgetId}
					budgetMode={budgetMode}
					accounts={accounts}
					groups={groups}
					tags={tags}
					attributionMembers={attributionMembers}
					goals={goals}
					currency={currency}
					defaultAccountId={accountId}
					mode="create"
					onCancel={() => setShowAddForm(false)}
					onSaved={() => setShowAddForm(false)}
				/>
			)}

			{/* Row / Fetch Error Banner */}
			{(rowError || txError) && (
				<Alert variant="destructive" data-testid="register-error">
					<AlertCircle className="size-4" />
					<AlertDescription>
						{rowError ??
							(txErrorObj instanceof Error
								? txErrorObj.message
								: "Failed to load transactions")}
					</AlertDescription>
				</Alert>
			)}

			{/* Transactions Table */}
			<div className="overflow-x-auto rounded-xl border bg-card shadow-xs">
				<table className="w-full text-left text-sm">
					<thead className="border-b bg-muted/40 text-xs font-medium text-muted-foreground">
						<tr>
							<th className="w-9 px-3 py-2.5">
								<input
									type="checkbox"
									aria-label="Select all visible transactions"
									checked={allVisibleSelected}
									disabled={selectableTransactions.length === 0}
									onChange={toggleSelectAll}
									className="size-4 rounded border-input accent-primary disabled:cursor-not-allowed disabled:opacity-50"
								/>
							</th>
							{isAllAccounts && <th className="px-3 py-2.5">Account</th>}
							<th className="px-3 py-2.5">Date</th>
							<th className="px-3 py-2.5">Payee</th>
							<th className="px-3 py-2.5">Category</th>
							<th className="px-3 py-2.5">Memo</th>
							<th className="px-3 py-2.5">Tags</th>
							<th className="px-3 py-2.5 text-right">Outflow</th>
							<th className="px-3 py-2.5 text-right">Inflow</th>
							<th className="w-16 px-2 py-2.5 text-center">Cleared</th>
							<th className="w-24 px-3 py-2.5 text-right">Actions</th>
						</tr>
					</thead>

					<tbody className="divide-y">
						{txLoading && visibleTransactions.length === 0 ? (
							<tr>
								<td colSpan={tableColCount} className="p-4">
									<div className="space-y-2">
										<Skeleton className="h-8 w-full" />
										<Skeleton className="h-8 w-full" />
										<Skeleton className="h-8 w-full" />
									</div>
								</td>
							</tr>
						) : visibleTransactions.length === 0 ? (
							<tr>
								<td
									colSpan={tableColCount}
									className="px-4 py-10 text-center text-sm text-muted-foreground"
								>
									No transactions match your current view.
								</td>
							</tr>
						) : (
							(filters.groupByAttribution && attributionMembers
								? groupByMemberAttribution(
										visibleTransactions,
										attributionMembers,
										(tx) => tx.attributedUserId,
									)
								: [
										{
											key: "all",
											label: "",
											userId: null,
											items: visibleTransactions,
										},
									]
							).map((section) => (
								<Fragment key={section.key}>
									{filters.groupByAttribution && attributionMembers && (
										<tr
											data-testid={`attribution-group-${section.key}`}
											className="bg-muted/35 text-xs font-semibold text-muted-foreground"
										>
											<td colSpan={tableColCount} className="px-3 py-1.5">
												<div className="flex items-center gap-2">
													<MemberAttributionGroupHeading
														members={attributionMembers}
														userId={section.userId}
														label={section.label}
													/>
													<Badge
														variant="secondary"
														className="h-4 px-1.5 text-[10px]"
													>
														{section.items.length}
													</Badge>
												</div>
											</td>
										</tr>
									)}
									{section.items.map((tx) => {
										const isEditing = canEditAmounts && editingId === tx.id;
										const isSelected = selectedIds.has(tx.id);
										const isSplitRow = tx.splits.length > 0;
										const isSplitsExpanded = expandedSplits.has(tx.id);
										const txAccountClosed =
											accountById.get(tx.accountId)?.closed !== false;
										const rowReadOnly = txAccountClosed || !canEdit;
										const canHideRow = tx.entryKind === "normal";
										const attachmentCount = tx.attachmentCount ?? 0;
										const hideActionLabel = tx.isHidden
											? TRANSACTION_UNHIDE_ACTION_LABELS[budgetMode]
											: TRANSACTION_HIDE_ACTION_LABELS[budgetMode];

										if (isEditing) {
											const counterpartAccountId =
												tx.splitTransferParent?.accountId ??
												visibleTransactions.find(
													(other) => other.id === tx.transferTransactionId,
												)?.accountId;
											return (
												<tr key={tx.id} className="bg-muted/20">
													<td colSpan={tableColCount} className="p-2">
														<TransactionFormRow
															key={`${tx.id}:${currency}`}
															budgetId={budgetId}
															budgetMode={budgetMode}
															accounts={accounts}
															groups={groups}
															tags={tags}
															attributionMembers={attributionMembers}
															goals={goals}
															currency={currency}
															defaultAccountId={accountId}
															initialTransferAccountId={counterpartAccountId}
															mode="edit"
															transaction={tx}
															onCancel={() => setEditingId(null)}
															onSaved={(saved) => {
																setEditingId(null);
																setQuickRule(
																	canEdit ? quickRuleSource(tx, saved) : null,
																);
															}}
														/>
													</td>
												</tr>
											);
										}

										return (
											<Fragment key={tx.id}>
												<tr
													data-testid={`transaction-row-${tx.id}`}
													className={cn(
														"transition-colors hover:bg-muted/30",
														!rowReadOnly && isSelected && "bg-primary/5",
														tx.reconciled && "bg-muted/15",
														tx.isHidden && "bg-muted/25 opacity-80",
													)}
												>
													<td className="px-3 py-2">
														<input
															type="checkbox"
															aria-label={`Select transaction ${tx.payeeName ?? tx.date}`}
															checked={!rowReadOnly && isSelected}
															disabled={rowReadOnly}
															onChange={() => {
																if (!rowReadOnly) toggleSelectOne(tx.id);
															}}
															className="size-4 rounded border-input accent-primary disabled:cursor-not-allowed disabled:opacity-50"
														/>
													</td>

													{isAllAccounts && (
														<td className="px-3 py-2 text-xs font-medium whitespace-nowrap">
															<Link
																to="/budgets/$budgetId/accounts/$accountId"
																params={{ budgetId, accountId: tx.accountId }}
																className="hover:underline"
															>
																{tx.accountName}
															</Link>
														</td>
													)}

													<td className="px-3 py-2 font-mono text-xs whitespace-nowrap">
														{tx.date}
													</td>

													<td className="px-3 py-2">
														<div className="flex flex-col gap-1">
															<div className="flex flex-wrap items-center gap-1.5">
																{tx.transferTransactionId && (
																	<ArrowLeftRight
																		className="size-3.5 shrink-0 text-muted-foreground"
																		aria-label="Transfer"
																	/>
																)}
																{tx.splitTransferParent && (
																	<SplitTransferParentLink
																		budgetId={budgetId}
																		parent={tx.splitTransferParent}
																	/>
																)}
																{tx.originalStatement ? (
																	<Tooltip>
																		<TooltipTrigger
																			render={
																				<button
																					type="button"
																					data-testid={`original-statement-trigger-${tx.id}`}
																					className="cursor-help text-left font-medium underline decoration-muted-foreground/40 decoration-dotted underline-offset-2"
																				/>
																			}
																		>
																			{tx.payeeName ??
																				(tx.transferTransactionId
																					? "Transfer"
																					: "No Payee")}
																		</TooltipTrigger>
																		<TooltipContent
																			data-testid={`original-statement-tooltip-${tx.id}`}
																		>
																			<div className="space-y-0.5">
																				<div className="text-[10px] font-semibold uppercase tracking-wide opacity-80">
																					Original Statement
																				</div>
																				<div className="break-all">
																					{tx.originalStatement}
																				</div>
																			</div>
																		</TooltipContent>
																	</Tooltip>
																) : (
																	<span className="font-medium">
																		{tx.payeeName ??
																			(tx.transferTransactionId
																				? "Transfer"
																				: "No Payee")}
																	</span>
																)}
																<BankSyncBadges
																	budgetId={budgetId}
																	transaction={tx}
																	readOnly={rowReadOnly}
																	onError={setRowError}
																/>
																{attributionMembers && (
																	<MemberAttributionBadge
																		testId={`attribution-badge-${tx.id}`}
																		userId={tx.attributedUserId ?? null}
																		members={attributionMembers}
																		showSrLabel
																	/>
																)}
																{goals && (
																	<GoalLinkBadge
																		testId={`goal-link-badge-${tx.id}`}
																		fields={tx}
																		goals={goals}
																	/>
																)}
																{tx.reviewStatus === "needs_review" && (
																	<NeedsReviewBadge transactionId={tx.id} />
																)}
																{tx.entryKind === "normal" &&
																	(tx.reviewStatus === "needs_review" ? (
																		<Button
																			type="button"
																			variant="secondary"
																			size="xs"
																			data-testid={`review-toggle-${tx.id}`}
																			disabled={
																				rowReadOnly ||
																				updateTransaction.isPending
																			}
																			aria-label={`Mark transaction ${tx.payeeName ?? tx.id} as reviewed`}
																			onClick={() =>
																				handleSetReviewStatus(tx, "reviewed")
																			}
																			className="h-5 px-1.5 text-[11px]"
																		>
																			<Check className="size-2.5" />
																			Mark Reviewed
																		</Button>
																	) : (
																		<Button
																			type="button"
																			variant="ghost"
																			size="xs"
																			data-testid={`review-toggle-${tx.id}`}
																			disabled={
																				rowReadOnly ||
																				updateTransaction.isPending
																			}
																			aria-label={`Flag transaction ${tx.payeeName ?? tx.id} as needs review`}
																			onClick={() =>
																				handleSetReviewStatus(
																					tx,
																					"needs_review",
																				)
																			}
																			className="h-5 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
																		>
																			<Eye className="size-2.5" />
																			{REVIEW_STATUS_LABELS.needs_review}
																		</Button>
																	))}
																{attachmentCount > 0 && (
																	<Button
																		type="button"
																		variant="ghost"
																		size="xs"
																		data-testid={`attachments-badge-${tx.id}`}
																		aria-label={`${attachmentCount} ${attachmentCount === 1 ? "attachment" : "attachments"} for ${tx.payeeName ?? tx.id}`}
																		onClick={() => setAttachmentsRow(tx)}
																		className="h-5 gap-1 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
																	>
																		<Paperclip className="size-2.5" />
																		{attachmentCount > 1 && (
																			<span>{attachmentCount}</span>
																		)}
																	</Button>
																)}
																{tx.isHidden && (
																	<Badge
																		variant="outline"
																		data-testid={`hidden-badge-${tx.id}`}
																		className="gap-1 border-amber-500/40 bg-amber-500/10 text-[11px] font-medium text-amber-700 dark:text-amber-300"
																	>
																		<EyeOff className="size-2.5" />
																		{
																			TRANSACTION_HIDDEN_BADGE_LABELS[
																				budgetMode
																			]
																		}
																	</Badge>
																)}
															</div>
															{tx.reviewNote && (
																<p
																	data-testid={`review-note-${tx.id}`}
																	className="inline-flex w-fit items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-900 dark:text-amber-200"
																>
																	<MessageSquare className="size-3 shrink-0" />
																	<span>{tx.reviewNote}</span>
																</p>
															)}
														</div>
													</td>

													<td className="px-3 py-2 text-xs">
														{isSplitRow ? (
															<button
																type="button"
																onClick={() => toggleExpandSplits(tx.id)}
																className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
															>
																{isSplitsExpanded ? (
																	<ChevronDown className="size-3.5" />
																) : (
																	<ChevronRight className="size-3.5" />
																)}
																<Split className="size-3" />
																Split ({tx.splits.length})
															</button>
														) : tx.categoryName ? (
															<span>{tx.categoryName}</span>
														) : tx.transferTransactionId ? (
															<span className="text-muted-foreground">
																Category not needed
															</span>
														) : (
															<span className="text-muted-foreground">
																{UNCATEGORIZED_TRANSACTION_LABELS[budgetMode]}
															</span>
														)}
													</td>

													<td className="max-w-48 truncate px-3 py-2 text-xs text-muted-foreground">
														{tx.memo ?? ""}
													</td>

													<td className="px-3 py-2">
														{rowReadOnly ? (
															<TagPillList tags={tx.tags} size="xs" />
														) : (
															<TagPicker
																tags={tags}
																selectedIds={tx.tags.map((t) => t.id)}
																selectedTags={tx.tags}
																onChange={(nextTagIds) =>
																	handleUpdateRowTags(tx, nextTagIds)
																}
																disabled={updateTransaction.isPending}
																ariaLabel={`Edit tags for ${tx.payeeName ?? tx.id}`}
																compact
															/>
														)}
													</td>

													<RegisterAmountCells
														amount={tx.amount}
														currency={currency}
														showZero={Boolean(tx.splitTransferParent)}
													/>

													<td className="px-2 py-2 text-center">
														{tx.reconciled ? (
															<Tooltip>
																<TooltipTrigger
																	render={
																		<button
																			type="button"
																			disabled
																			aria-label="Reconciled (locked)"
																			data-testid={`reconciled-lock-${tx.id}`}
																			className="inline-flex size-7 items-center justify-center rounded-md text-emerald-600 opacity-90 dark:text-emerald-400"
																		/>
																	}
																>
																	<Lock className="size-3.5" />
																</TooltipTrigger>
																<TooltipContent>
																	Reconciled — locked from un-clearing or
																	deletion
																</TooltipContent>
															</Tooltip>
														) : (
															<Button
																type="button"
																variant="ghost"
																size="icon-xs"
																aria-label={
																	tx.cleared ? "Mark uncleared" : "Mark cleared"
																}
																disabled={
																	rowReadOnly || updateTransaction.isPending
																}
																onClick={() => handleToggleCleared(tx)}
															>
																{tx.cleared ? (
																	<CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
																) : (
																	<Circle className="size-4 text-muted-foreground" />
																)}
															</Button>
														)}
													</td>

													<td className="px-3 py-2 text-right whitespace-nowrap">
														<div className="inline-flex items-center gap-1">
															{canEdit &&
																quickRule?.transactionId === tx.id && (
																	<MakeRuleButton
																		payeeName={tx.payeeName ?? tx.id}
																		onClick={() => setQuickRuleOpen(true)}
																	/>
																)}
															{canHideRow ? (
																<Tooltip>
																	<TooltipTrigger
																		render={
																			<Button
																				type="button"
																				variant="ghost"
																				size="icon-xs"
																				aria-label={`${hideActionLabel}: ${tx.payeeName ?? tx.id}`}
																				aria-pressed={tx.isHidden}
																				disabled={
																					rowReadOnly ||
																					updateTransaction.isPending
																				}
																				onClick={() => handleToggleHidden(tx)}
																			/>
																		}
																	>
																		{tx.isHidden ? (
																			<Eye className="size-3.5 text-amber-600 dark:text-amber-400" />
																		) : (
																			<EyeOff className="size-3.5 text-muted-foreground" />
																		)}
																	</TooltipTrigger>
																	<TooltipContent>
																		{hideActionLabel}
																	</TooltipContent>
																</Tooltip>
															) : (
																<Tooltip>
																	<TooltipTrigger
																		render={
																			<Button
																				type="button"
																				variant="ghost"
																				size="icon-xs"
																				aria-label={`${TRANSACTION_HIDE_ACTION_LABELS[budgetMode]} unavailable for ${tx.payeeName ?? tx.id}`}
																				disabled
																			/>
																		}
																	>
																		<EyeOff className="size-3.5 text-muted-foreground/50" />
																	</TooltipTrigger>
																	<TooltipContent>
																		Opening balance and reconciliation
																		adjustment entries cannot be hidden
																	</TooltipContent>
																</Tooltip>
															)}

															{canEdit && (
																<Button
																	type="button"
																	variant="ghost"
																	size="icon-xs"
																	aria-label={`Add attachment for ${tx.payeeName ?? tx.id}`}
																	onClick={() => setAttachmentsRow(tx)}
																>
																	<FilePlus className="size-3.5" />
																</Button>
															)}

															<Button
																type="button"
																variant="ghost"
																size="icon-xs"
																aria-label={`Edit transaction ${tx.payeeName ?? tx.id}`}
																disabled={rowReadOnly || !canEditAmounts}
																onClick={() => {
																	setShowAddForm(false);
																	setEditingId(tx.id);
																}}
															>
																<Pencil className="size-3.5" />
															</Button>

															{tx.reconciled ? (
																<Tooltip>
																	<TooltipTrigger
																		render={
																			<Button
																				type="button"
																				variant="ghost"
																				size="icon-xs"
																				aria-label={`Delete transaction ${tx.payeeName ?? tx.id}`}
																				disabled
																			/>
																		}
																	>
																		<Trash2 className="size-3.5 text-muted-foreground" />
																	</TooltipTrigger>
																	<TooltipContent>
																		Cannot delete a reconciled transaction
																	</TooltipContent>
																</Tooltip>
															) : (
																<Button
																	type="button"
																	variant="ghost"
																	size="icon-xs"
																	aria-label={`Delete transaction ${tx.payeeName ?? tx.id}`}
																	disabled={
																		rowReadOnly ||
																		!canEditAmounts ||
																		deleteTransaction.isPending
																	}
																	onClick={() => handleDeleteRow(tx)}
																>
																	<Trash2 className="size-3.5 text-destructive" />
																</Button>
															)}
														</div>
													</td>
												</tr>

												{isSplitRow &&
													isSplitsExpanded &&
													tx.splits.map((split, index) => (
														<tr
															key={split.id}
															data-testid={`split-row-${split.id}`}
															className="bg-muted/20 text-xs text-muted-foreground"
														>
															<td colSpan={isAllAccounts ? 4 : 3} />
															<td className="px-3 py-1.5 pl-6">
																<div className="flex flex-wrap items-center gap-1.5">
																	<span>
																		↳ {index + 1}.{" "}
																		{split.transferAccountId
																			? `Transfer: ${accountById.get(split.transferAccountId)?.name ?? "Unavailable account"}${split.categoryName ? ` · ${split.categoryName}` : ""}`
																			: (split.categoryName ??
																				UNCATEGORIZED_TRANSACTION_LABELS[
																					budgetMode
																				])}
																	</span>
																	{attributionMembers && (
																		<MemberAttributionBadge
																			testId={`split-attribution-badge-${split.id}`}
																			userId={split.attributedUserId ?? null}
																			members={attributionMembers}
																			showSrLabel
																		/>
																	)}
																	{goals && (
																		<GoalLinkBadge
																			testId={`split-goal-link-badge-${split.id}`}
																			fields={split}
																			goals={goals}
																		/>
																	)}
																</div>
															</td>
															<td className="px-3 py-1.5">
																{split.memo ?? ""}
															</td>
															<td className="px-3 py-1.5">
																<TagPillList tags={split.tags} size="xs" />
															</td>
															<RegisterAmountCells
																amount={split.amount}
																currency={currency}
																split
															/>
															<td colSpan={2} />
														</tr>
													))}
											</Fragment>
										);
									})}
								</Fragment>
							))
						)}
					</tbody>
				</table>
			</div>

			{/* Load More Pagination */}
			{hasNextPage && (
				<div className="flex justify-center pt-1">
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={isFetchingNextPage}
						onClick={() => void handleLoadMore()}
					>
						{isFetchingNextPage ? "Loading..." : "Load More"}
					</Button>
				</div>
			)}
		</div>
	);

	return (
		<TooltipProvider>
			<div
				className="flex flex-col gap-4 p-4"
				data-testid="transaction-register"
			>
				{/* Account Header Bar */}
				<div
					className="flex flex-col gap-4 rounded-xl border bg-card p-4 shadow-xs"
					data-testid="register-header"
				>
					<div className="flex flex-wrap items-start justify-between gap-3">
						<div className="space-y-1">
							<div className="flex flex-wrap items-center gap-2">
								<h1 className="text-xl font-semibold tracking-tight">
									{currentAccount ? currentAccount.name : "All Accounts"}
								</h1>
								{currentAccount ? (
									<>
										<Badge
											variant="secondary"
											data-testid="account-subtype-badge"
										>
											{ACCOUNT_TYPE_LABELS[currentAccount.type]}
										</Badge>
										<Badge variant="outline">
											{accountClassificationLabel(currentAccount)}
										</Badge>
										{currentAccount.closed && (
											<Badge variant="destructive">Closed</Badge>
										)}
									</>
								) : (
									<Badge variant="secondary">
										{openAccountCount} open account
										{openAccountCount === 1 ? "" : "s"}
									</Badge>
								)}
							</div>
							{isClosedAccount && (
								<p className="text-xs text-muted-foreground">
									This account is closed. Reopen it from Edit Account to add or
									import transactions.
								</p>
							)}
						</div>

						<div className="flex flex-wrap items-center gap-2">
							{currentAccount && (
								<>
									{isInvestmentAccount && (
										<Button
											variant="outline"
											size="sm"
											nativeButton={false}
											render={
												<Link
													to="/budgets/$budgetId/investments/$accountId"
													params={{ budgetId, accountId: currentAccount.id }}
												/>
											}
										>
											View Holdings
										</Button>
									)}
									{canEdit && (
										<Button
											type="button"
											variant="outline"
											size="sm"
											onClick={() => setEditAccountOpen(true)}
										>
											<Settings2 className="size-3.5" />
											Edit Account
										</Button>
									)}
									{!isHoldingsValued && (
										<Button
											type="button"
											variant={isReconciling ? "secondary" : "outline"}
											size="sm"
											disabled={
												!canEditAmounts || Boolean(focusedTransactionId)
											}
											onClick={() => {
												setActiveTab("transactions");
												if (isReconciling) {
													setReconcileOpen(true);
												} else {
													setIsReconciling(true);
												}
											}}
										>
											<Scale className="size-3.5" />
											{isReconciling ? "Finish Reconciliation" : "Reconcile"}
										</Button>
									)}
								</>
							)}
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={!canAddTransaction}
								onClick={() => setImportOpen(true)}
							>
								<Upload className="size-3.5" />
								Import File
							</Button>
							<Button
								type="button"
								size="sm"
								disabled={!canAddTransaction}
								onClick={() => {
									setActiveTab("transactions");
									setEditingId(null);
									setShowAddForm((prev) => !prev);
								}}
							>
								<Plus className="size-3.5" />
								Add Transaction
							</Button>
						</div>
					</div>

					{/* Balance Pills */}
					<div className="grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-3">
						<div className="space-y-0.5">
							<span className="text-xs text-muted-foreground">
								Cleared Balance
							</span>
							<p
								className="font-mono text-base font-semibold"
								data-testid="cleared-balance"
							>
								{formatAmount(balances.cleared, currency)}
							</p>
						</div>
						<div className="space-y-0.5">
							<span className="text-xs text-muted-foreground">
								Uncleared Balance
							</span>
							<p
								className="font-mono text-base font-semibold"
								data-testid="uncleared-balance"
							>
								{formatAmount(balances.uncleared, currency)}
							</p>
						</div>
						<div className="space-y-0.5">
							<span className="text-xs text-muted-foreground">
								Working Balance
							</span>
							<p
								className={cn(
									"font-mono text-base font-semibold",
									balances.working < 0
										? "text-destructive"
										: "text-emerald-600 dark:text-emerald-400",
								)}
								data-testid="working-balance"
							>
								{formatAmount(balances.working, currency)}
							</p>
						</div>
					</div>

					{currentAccount?.loanTerms && (
						<LoanTermsSummary
							terms={currentAccount.loanTerms}
							currency={currency}
						/>
					)}

					{showsNotesAndHistory && currentAccount && (
						<TrackingAccountNotes
							key={currentAccount.id}
							budgetId={budgetId}
							account={currentAccount}
							readOnly={!canEdit}
						/>
					)}
				</div>

				{showsNotesAndHistory && currentAccount ? (
					<Tabs
						value={activeTab}
						onValueChange={(value) =>
							setActiveTab(value as "transactions" | "balance-history")
						}
					>
						<TabsList data-testid="tracking-account-tabs">
							<TabsTrigger value="transactions">Transactions</TabsTrigger>
							<TabsTrigger value="balance-history">Balance History</TabsTrigger>
						</TabsList>

						<TabsContent value="transactions">
							{transactionsSection}
						</TabsContent>

						<TabsContent value="balance-history">
							<AccountBalanceHistory
								budgetId={budgetId}
								account={currentAccount}
								currency={currency}
								readOnly={!canEditAmounts}
							/>
						</TabsContent>
					</Tabs>
				) : (
					transactionsSection
				)}

				{/* Modals */}
				{currentAccount && (
					<>
						{canEdit && (
							<EditAccountDialog
								budgetId={budgetId}
								account={currentAccount}
								currency={currency}
								attributionMembers={attributionMembers}
								open={editAccountOpen}
								onOpenChange={setEditAccountOpen}
							/>
						)}
						{canEditAmounts && (
							<ReconcileDialog
								budgetId={budgetId}
								account={currentAccount}
								currency={currency}
								open={reconcileOpen}
								onOpenChange={setReconcileOpen}
								onReconciled={() => setIsReconciling(false)}
							/>
						)}
					</>
				)}

				{canEditAmounts && (
					<ImportDialog
						budgetId={budgetId}
						accounts={accounts}
						defaultAccountId={accountId}
						currency={currency}
						open={importOpen}
						onOpenChange={setImportOpen}
					/>
				)}
			</div>
		</TooltipProvider>
	);
}

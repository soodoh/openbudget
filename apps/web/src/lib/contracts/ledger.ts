import type {
	AccountBalanceSnapshotSource,
	AccountType,
	AttachmentMimeType,
	BulkPayeeAction,
	Day,
	EntryKind,
	GoalLinkKind,
	InvestmentValuationMode,
	Minor,
	PayeeAutoCategoryMode,
	ReviewStatus,
	TagColor,
	TagFilterMode,
	TransactionMatchState,
} from "./common";
import type { LoanPairing } from "./loan-pairing";
import type { CardTerms, LoanTerms, LoanTermsPatch } from "./loans";

export interface AccountSummary {
	id: string;
	budgetId: string;
	name: string;
	type: AccountType;
	onBudget: boolean;
	closed: boolean;
	/** The day a closed account closed; `null` while open. */
	closedDate: string | null;
	notes: string | null;
	sortOrder: number;
	/** Member Attribution: the member's user ID, or null for Shared. */
	attributedUserId?: string | null;
	valuationMode?: InvestmentValuationMode;
	cashSettlementBalance?: Minor;
	/** A **Loan Account**'s terms; null for every other account. */
	loanTerms: LoanTerms | null;
	/**
	 * Whether a **Loan Account** posts its interest, escrow and fees on each due
	 * date; null for every other account.
	 */
	autoInterestEnabled: boolean | null;
	/** A **Loan Account**'s **Paired Category**; null without one. */
	pairedCategoryId: string | null;
	/** A credit card **Budget Account**'s saved terms; null for every other account. */
	cardTerms: CardTerms | null;
	workingBalance: Minor;
	clearedBalance: Minor;
	unclearedBalance: Minor;
	linkedCategoryId: string | null;
}

export interface CreateAccountInput {
	name: string;
	type: AccountType;
	onBudget?: boolean;
	notes?: string | null;
	attributedUserId?: string | null;
	valuationMode?: InvestmentValuationMode;
	cashSettlementBalance?: Minor;
	/** **Loan Accounts** only. Terms left out start at zero, due on the 1st. */
	loanTerms?: LoanTermsPatch;
	/** **Loan Accounts** in **Zero-Based Mode** only. */
	pairing?: LoanPairing | null;
	/** Credit card **Budget Accounts** only. */
	cardTerms?: CardTerms | null;
	/** Negative for what a loan or other liability owes. */
	openingBalance?: Minor;
	openingDate?: Day;
}

export interface UpdateAccountInput {
	name?: string;
	type?: AccountType;
	onBudget?: boolean;
	closed?: boolean;
	notes?: string | null;
	sortOrder?: number;
	/** **Loan Accounts** only. Terms left out keep their value. */
	loanTerms?: LoanTermsPatch;
	/** **Loan Accounts** only. */
	autoInterestEnabled?: boolean;
	/** **Loan Accounts** in **Zero-Based Mode** only. `null` unpairs the loan. */
	pairing?: LoanPairing | null;
	/** Credit card **Budget Accounts** only. `null` clears them. */
	cardTerms?: CardTerms | null;
	attributedUserId?: string | null;
	/** With a changed `attributedUserId`, also re-attribute existing transactions. */
	applyAttributionToExisting?: boolean;
}

export interface AccountBalanceSnapshotDto {
	id: string;
	accountId: string;
	date: Day;
	balance: Minor;
	source: AccountBalanceSnapshotSource;
	createdAt: string;
	updatedAt: string;
}

export interface UpsertAccountBalanceSnapshotInput {
	date: Day;
	balance: Minor;
	source?: AccountBalanceSnapshotSource;
}

export interface ImportAccountBalanceSnapshotsCsvInput {
	contents: string;
}

export interface ImportAccountBalanceSnapshotsCsvResult {
	importedCount: number;
	createdCount: number;
	updatedCount: number;
	snapshots: AccountBalanceSnapshotDto[];
}

export interface PayeeSummary {
	id: string;
	budgetId: string;
	name: string;
	autoCategoryId: string | null;
	autoCategoryMode: PayeeAutoCategoryMode;
	/** Hidden Payees are left out of register suggestions but keep their rows. */
	isHidden: boolean;
}

/**
 * Every kind of row that can point at a Payee, with its display labels. Adding
 * a kind here makes the server's reference counting and the counts require it.
 */
export const PAYEE_REFERENCE_KIND_LABELS = {
	transactions: { one: "transaction", other: "transactions" },
	splits: { one: "split", other: "splits" },
	scheduledTransactions: {
		one: "scheduled transaction",
		other: "scheduled transactions",
	},
	scheduledSplits: { one: "scheduled split", other: "scheduled splits" },
	transactionRules: {
		one: "Transaction Rule",
		other: "Transaction Rules",
	},
} as const satisfies Record<string, { one: string; other: string }>;
export type PayeeReferenceKind = keyof typeof PAYEE_REFERENCE_KIND_LABELS;
export const PAYEE_REFERENCE_KIND_KEYS = Object.keys(
	PAYEE_REFERENCE_KIND_LABELS,
) as PayeeReferenceKind[];

/** Rows that point at a Payee, per reference kind, plus their sum. */
export type PayeeReferenceCounts = Record<PayeeReferenceKind, number> & {
	total: number;
};

/** A row of the Settings > Payees catalog. */
export interface PayeeListItem extends PayeeSummary {
	/** System Payees are resolved by name by the ledger and cannot be renamed. */
	isSystem: boolean;
	references: PayeeReferenceCounts;
}

/**
 * The Payees a picker offers: hidden ones are left out unless one is the
 * current value, so an existing choice stays visible.
 */
export function selectablePayees<
	T extends Pick<PayeeSummary, "id" | "isHidden">,
>(payees: readonly T[], currentId: string | null | undefined): T[] {
	return payees.filter(({ id, isHidden }) => !isHidden || id === currentId);
}

/**
 * Select Unused picks Payees nothing points at. System Payees are never
 * picked: the ledger recreates them by name, so they are never deletable.
 */
export function isUnusedPayee(
	payee: Pick<PayeeListItem, "isSystem" | "references">,
): boolean {
	return !payee.isSystem && payee.references.total === 0;
}

export interface TagUsageCounts {
	transactions: number;
	splits: number;
	/** Tag placements on scheduled transactions and their split lines. */
	scheduledTransactions: number;
	total: number;
}

/** An Attachment's metadata; the file is downloaded from its own route. */
export interface AttachmentSummary {
	id: string;
	budgetId: string;
	transactionId: string;
	filename: string;
	mimeType: AttachmentMimeType;
	sizeBytes: number;
	sha256: string;
	uploadedByUserId: string | null;
	createdAt: string;
}

export interface TagReference {
	id: string;
	name: string;
	color: TagColor;
	isArchived: boolean;
}

export interface TagSummary extends TagReference {
	budgetId: string;
	sortOrder: number;
	usageCount: number;
	usage: TagUsageCounts;
}

export interface CreateTagInput {
	name: string;
	color?: TagColor;
}

export interface UpdateTagInput {
	name?: string;
	color?: TagColor;
	isArchived?: boolean;
	sortOrder?: number;
}

export interface ReorderTagsInput {
	orderedIds: string[];
}

export interface DeleteTagResult {
	ok: true;
	deletedTagId: string;
	removedUsageCount: number;
}

export interface SplitDraft {
	/** Retain this line (and its counterpart) when replacing a parent's splits. */
	id?: string;
	categoryId?: string | null;
	payeeId?: string | null;
	transferAccountId?: string | null;
	amount: Minor;
	memo?: string | null;
	tagIds?: string[];
	/** Member Attribution override; omitted keeps the line's, or inherits the parent's. */
	attributedUserId?: string | null;
	/**
	 * With `goalLinkKind`: the line's Goal link; both null unlink. Omitted keeps
	 * it, or takes the link of the transaction being split if the line can hold it.
	 */
	goalId?: string | null;
	goalLinkKind?: GoalLinkKind | null;
}

export interface TransactionSplitDto {
	id: string;
	transactionId: string;
	payeeId: string | null;
	transferTransactionId: string | null;
	transferAccountId: string | null;
	categoryId: string | null;
	categoryName: string | null;
	amount: Minor;
	memo: string | null;
	/** Member Attribution: the member's user ID, or null for Shared (always sent). */
	attributedUserId?: string | null;
	/** The linked Goal, or null (always sent). A split's links are on its lines. */
	goalId?: string | null;
	goalLinkKind?: GoalLinkKind | null;
	tags: TagReference[];
}

export interface TransactionDto {
	id: string;
	accountId: string;
	accountName: string;
	date: Day;
	amount: Minor;
	payeeId: string | null;
	payeeName: string | null;
	categoryId: string | null;
	categoryName: string | null;
	memo: string | null;
	originalStatement: string | null;
	cleared: boolean;
	reconciled: boolean;
	/** Version of a reconciled row, used to reject stale move confirmations. */
	reconciliationVersion?: number;
	reviewStatus: ReviewStatus;
	reviewerId: string | null;
	reviewNote: string | null;
	/** Member Attribution: the member's user ID, or null for Shared (always sent). */
	attributedUserId?: string | null;
	/** The linked Goal, or null (always sent). A split's links are on its lines. */
	goalId?: string | null;
	goalLinkKind?: GoalLinkKind | null;
	isHidden: boolean;
	transferTransactionId: string | null;
	splitTransferParent?: {
		id: string;
		accountId: string;
		accountName: string;
		date: Day;
		splitId: string;
		splitMemo: string | null;
		splitPosition: number;
		splitCount: number;
	};
	scheduledTransactionId: string | null;
	importId: string | null;
	/** The Bank Connection that imported the row, while it still exists. */
	bankConnectionId?: string | null;
	/** The provider's id for a synced row. */
	externalTransactionId?: string | null;
	/** `matched` shows the Matched badge with Unmatch. */
	matchState?: TransactionMatchState;
	/** Set on a row promoted from a Pending Transaction with Enter Now. */
	matchedFromPendingId?: string | null;
	entryKind: EntryKind;
	/** How many Attachments the row has; the Register's paperclip badge. */
	attachmentCount?: number;
	tags: TagReference[];
	splits: TransactionSplitDto[];
}

export interface CreateTransactionInput {
	accountId: string;
	date: Day;
	amount: Minor;
	payeeId?: string | null;
	payeeName?: string;
	categoryId?: string | null;
	memo?: string | null;
	originalStatement?: string | null;
	cleared?: boolean;
	reviewStatus?: ReviewStatus;
	reviewerId?: string | null;
	reviewNote?: string | null;
	attributedUserId?: string | null;
	/** With `goalLinkKind`, Forecast Mode only: omitted keeps the link; both null unlink. */
	goalId?: string | null;
	goalLinkKind?: GoalLinkKind | null;
	isHidden?: boolean;
	transferAccountId?: string | null;
	tagIds?: string[];
	splits?: SplitDraft[];
}

export type UpdateTransactionInput = Partial<
	Omit<CreateTransactionInput, "originalStatement">
>;

export interface TransactionListFilter {
	accountId?: string;
	onBudget?: boolean;
	entryKind?: EntryKind;
	transactionId?: string;
	categoryId?: string;
	categoryIds?: string[];
	uncategorized?: boolean;
	payeeId?: string;
	startDate?: Day;
	endDate?: Day;
	cleared?: boolean;
	reconciled?: boolean;
	reviewStatus?: ReviewStatus;
	/** A member's user ID, or `none` for Anyone (unassigned). */
	reviewerId?: string;
	/** A member's user ID, or `shared` for Shared. */
	attributedUserId?: string;
	/** Matches rows linked to this Goal, or with a split line that is. */
	goalId?: string;
	isHidden?: boolean;
	tagIds?: string[];
	tagFilterMode?: TagFilterMode;
	/** `true` keeps rows with at least one Attachment, `false` those with none. */
	hasAttachments?: boolean;
	search?: string;
	cursor?: string;
	limit?: number;
}

export interface TransactionListResponse {
	transactions: TransactionDto[];
	nextCursor: string | null;
	hiddenCount: number;
}

export interface ConfirmedSplitRemoval {
	splitId: string;
	amount: Minor;
	deletesParent: boolean;
	parentAccountId: string;
	parentDate: Day;
}

export interface DeleteTransactionInput {
	confirmedSplitRemovals?: ConfirmedSplitRemoval[];
}

export interface ConfirmedReconciledMove {
	transactionId: string;
	sourceAccountId: string;
	version: number;
}

export interface MoveTransactionsInput {
	destinationAccountId: string;
	/** Reconciliation is account-specific; a successful move clears it on moved rows. */
	confirmedReconciledMoves?: ConfirmedReconciledMove[];
}

export type BulkTransactionInput = { transactionIds: string[] } & (
	| ({ action: "delete" } & DeleteTransactionInput)
	| { action: "duplicate" }
	| ({ action: "move_to_account" } & MoveTransactionsInput)
	| { action: "set_cleared"; cleared: boolean }
	| {
			action: "set_review_status";
			reviewStatus: ReviewStatus;
			reviewNote?: string | null;
	  }
	| { action: "set_review_note"; reviewNote: string | null }
	/** Reassigns the Reviewer of rows in the Review Queue; `null` is Anyone. */
	| { action: "set_reviewer"; reviewerId: string | null }
	| { action: "set_attribution"; attributedUserId: string | null }
	/**
	 * Links rows to a Goal, or unlinks them (both null). A split transaction's
	 * lines all get the link; `splitIds` changes only those lines instead.
	 */
	| {
			action: "set_goal_link";
			goalId?: string | null;
			goalLinkKind?: GoalLinkKind | null;
			splitIds?: string[];
	  }
	| { action: "set_memo"; memo: string | null }
	| { action: "set_hidden"; isHidden: boolean }
	| { action: "set_category"; categoryId: string | null }
	| { action: "add_tags"; tagIds: string[] }
	| { action: "remove_tags"; tagIds: string[] }
);

export interface ReconcilePreview {
	accountId: string;
	clearedBalance: Minor;
	statementBalance: Minor;
	difference: Minor;
	unreconciledCount: number;
}

export interface ReconcileInput {
	accountId: string;
	statementBalance: Minor;
	date: Day;
	createAdjustment?: boolean;
}

export interface ReconcileResult {
	reconciledCount: number;
	adjustmentTransactionId: string | null;
	clearedBalance: Minor;
}

/** Merge Payees: the survivor keeps its name and settings; sources are deleted. */
export interface MergePayeesInput {
	survivorId: string;
	sourceIds: string[];
	/** Also add a Transaction Rule renaming each source's statements to the survivor. */
	createRenameRule?: boolean;
}

/** Bulk Hide or Delete on the Payees checked in Settings > Payees. */
export interface BulkPayeeInput {
	action: BulkPayeeAction;
	payeeIds: string[];
}

export interface BulkPayeeResult {
	count: number;
}

export const PAYEE_NAME_COLLISION = "payee_name_collision";

/** Error body for a rename whose name already belongs to another Payee. */
export interface PayeeNameCollisionBody {
	error: string;
	code: typeof PAYEE_NAME_COLLISION;
	existingPayee: Pick<PayeeSummary, "id" | "name">;
}

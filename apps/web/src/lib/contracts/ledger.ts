import type {
	AccountBalanceSnapshotSource,
	AccountType,
	Day,
	EntryKind,
	FlagColor,
	Minor,
	ReviewStatus,
	TagColor,
} from "./common";

export interface AccountSummary {
	id: string;
	budgetId: string;
	name: string;
	type: AccountType;
	onBudget: boolean;
	closed: boolean;
	notes: string | null;
	sortOrder: number;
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
}

export interface TagUsageCounts {
	transactions: number;
	splits: number;
	scheduledTransactions: number;
	total: number;
}

export interface TagSummary {
	id: string;
	budgetId: string;
	name: string;
	color: TagColor;
	isArchived: boolean;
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
	categoryId: string | null;
	amount: Minor;
	memo?: string | null;
}

export interface TransactionSplitDto {
	id: string;
	transactionId: string;
	categoryId: string | null;
	categoryName: string | null;
	amount: Minor;
	memo: string | null;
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
	reviewStatus: ReviewStatus;
	reviewerId: string | null;
	reviewNote: string | null;
	isHidden: boolean;
	flagColor: FlagColor | null;
	transferTransactionId: string | null;
	importId: string | null;
	entryKind: EntryKind;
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
	isHidden?: boolean;
	flagColor?: FlagColor | null;
	transferAccountId?: string | null;
	splits?: SplitDraft[];
}

export type UpdateTransactionInput = Partial<
	Omit<CreateTransactionInput, "originalStatement">
>;

export interface TransactionListFilter {
	accountId?: string;
	categoryId?: string;
	payeeId?: string;
	startDate?: Day;
	endDate?: Day;
	cleared?: boolean;
	reconciled?: boolean;
	reviewStatus?: ReviewStatus;
	isHidden?: boolean;
	search?: string;
	cursor?: string;
	limit?: number;
}

export interface TransactionListResponse {
	transactions: TransactionDto[];
	nextCursor: string | null;
	hiddenCount: number;
}

export type BulkTransactionInput = { transactionIds: string[] } & (
	| { action: "delete" }
	| { action: "set_cleared"; cleared: boolean }
	| {
			action: "set_review_status";
			reviewStatus: ReviewStatus;
			reviewNote?: string | null;
	  }
	| { action: "set_review_note"; reviewNote: string | null }
	| { action: "set_hidden"; isHidden: boolean }
	| { action: "set_category"; categoryId: string | null }
	| { action: "set_flag"; flagColor: FlagColor | null }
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

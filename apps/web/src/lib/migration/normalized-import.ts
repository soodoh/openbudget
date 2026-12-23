import type { TransactionMatchSnapshot } from "@/lib/contracts/bank-sync";
import type { TargetDefinition } from "@/lib/contracts/budget";
import type {
	AccountBalanceSnapshotSource,
	AccountType,
	BankSyncProviderId,
	BudgetingScope,
	BudgetMode,
	CategoryGroupKind,
	Day,
	EntryKind,
	FlexBucket,
	ForecastLayout,
	ForecastPlanEntryKind,
	HoldingPricingSource,
	InvestmentAssetClass,
	InvestmentTransactionKind,
	InvestmentValuationMode,
	Minor,
	Month,
	PayeeAutoCategoryMode,
	ReviewStatus,
	ScheduledOccurrenceStatus,
	ScheduleFrequency,
	ScheduleStatus,
	TagColor,
	TransactionMatchState,
} from "@/lib/contracts/common";
import type {
	ForecastPlanTarget,
	RolloverColumns,
} from "@/lib/contracts/forecast";
import type { CardTerms, LoanTerms } from "@/lib/contracts/loans";
import type { ImportFileType } from "@/lib/contracts/planning";
import type {
	RuleActions,
	RuleCondition,
} from "@/lib/contracts/transaction-rules";

/**
 * The source-independent **Migration Import** IR. Every source adapter
 * (`lib/migration/sources/*`) parses its file into this shape, and
 * `commitNormalizedImport` writes it into a brand-new **Budget**.
 *
 * Rows point at each other by `ref`: an opaque string the adapter picks,
 * unique within its entity kind (accounts, Holdings, groups, categories,
 * payees, tags, transactions, splits). Refs never reach the database. The commit gives every
 * row a fresh id and resolves refs through its own maps, so nothing in the new
 * Budget carries a source id. `validateNormalizedImport` rejects refs that
 * don't resolve.
 *
 * Amounts are signed integer minor units of `budget.currency`. Add a field
 * here (and to the commit) before an adapter can carry it; an adapter must not
 * write to the database itself.
 */
export interface NormalizedBudgetImport {
	budget: NormalizedBudget;
	accounts: NormalizedAccount[];
	categoryGroups: NormalizedCategoryGroup[];
	categories: NormalizedCategory[];
	payees: NormalizedPayee[];
	tags: NormalizedTag[];
	transactions: NormalizedTransaction[];
	/** Monthly **Assigned** (Zero-Based Mode), one per Category and month. */
	assignments: NormalizedAssignment[];
	/** Forecast Mode **Planned** entries: sparse, as the planning store keeps them. */
	plannedEntries: NormalizedPlannedEntry[];
	/** Forecast Mode **Move Rollover** history. */
	rolloverMoves: NormalizedRolloverMove[];
	/** Forecast Mode **Reset Rollover** history. */
	rolloverResets: NormalizedRolloverReset[];
	/** Zero-Based Mode **Targets**, at most one per Category. */
	targets: NormalizedTarget[];
	/** **Target Snoozes**: a Target's Category and the month it is snoozed. */
	targetSnoozes: NormalizedTargetSnooze[];
	scheduledTransactions: NormalizedScheduledTransaction[];
	/** One per account and day. */
	balanceSnapshots: NormalizedBalanceSnapshot[];
	/** Investment Account **Holdings**: the positions behind a Holdings-mode balance. */
	investmentHoldings: NormalizedInvestmentHolding[];
	/** Off-budget **Investment Transactions**. They never change a Holding on import. */
	investmentTransactions: NormalizedInvestmentTransaction[];
	/** Bank Sync's "never import this provider id again" markers. */
	syncedTransactionTombstones: NormalizedSyncedTransactionTombstone[];
	/** **Transaction Rules** in cascade order: the first runs first. */
	transactionRules: NormalizedTransactionRule[];
	/** Saved **Focused Views**, in the order the Budget lists them. */
	focusedViews: NormalizedFocusedView[];
	/** Saved CSV/OFX column mappings for single-account file import. */
	importMappings: NormalizedImportMapping[];
}

/** Forecast Mode **Rollover** settings, keyed like the schema's columns. */
export type NormalizedRollover = RolloverColumns;

export interface NormalizedBudget {
	/** The source's Budget name; the user may rename it on commit. */
	name: string;
	currency: string;
	mode: BudgetMode;
	timezone: string;
	referenceMonthlyIncome: Minor | null;
	forecastLayout: ForecastLayout;
	flexLayoutInitialized: boolean;
	/** The Flex Budget's Rollover (Forecast Mode, Flex Layout). */
	flexBudgetRollover: NormalizedRollover;
}

export interface NormalizedAccount {
	ref: string;
	name: string;
	type: AccountType;
	onBudget: boolean;
	closed: boolean;
	notes: string | null;
	valuationMode?: InvestmentValuationMode;
	cashSettlementBalance?: Minor;
	/** The terms every **Loan Account** has; null for any other account. */
	loanTerms: LoanTerms | null;
	/**
	 * A **Loan Account**'s auto-interest. Left out, or with no start day, it
	 * starts from the first due date after the import, on unless turned off here.
	 */
	autoInterest?: {
		enabled: boolean;
		startsAfter: Day | null;
		lastPostedMonth: Month | null;
	};
	/** A **Loan Account**'s **Paired Category**, in a Zero-Based Budget only. */
	pairedCategoryRef?: string | null;
	/**
	 * A credit card **Budget Account**'s saved terms. A source may hand over
	 * only one of the two, which validation refuses.
	 */
	cardTerms?: Partial<CardTerms> | null;
	sortOrder: number;
	/**
	 * The balance the source itself reports for the account, if it has one.
	 * The preview compares it with the sum of the imported rows.
	 */
	sourceBalance: Minor | null;
}

export interface NormalizedInvestmentHolding {
	ref: string;
	/** The Investment Account the Holding belongs to. */
	accountRef: string;
	symbol: string | null;
	name: string;
	assetClass: InvestmentAssetClass;
	/** Exact decimal string; see `isValidHoldingQuantity`. */
	quantity: string;
	/** Per-unit average cost basis in `quoteCurrency` minor units. */
	averageCostBasis: Minor;
	quoteCurrency: string;
	pricingSource: HoldingPricingSource;
	/** Per-unit manual price in `quoteCurrency` minor units. */
	manualPrice: Minor | null;
	externalHoldingId: string | null;
}

export interface NormalizedInvestmentTransaction {
	accountRef: string;
	/** Null for a cash-only entry, or once its Holding was deleted. */
	holdingRef: string | null;
	date: Day;
	kind: InvestmentTransactionKind;
	/** Exact decimal string: shares, a split factor, or `"0"`. */
	quantity: string;
	/** Per-unit price in `currency` minor units. */
	unitPrice: Minor;
	/** Gross amount in `currency` minor units, before fees. */
	totalAmount: Minor;
	fees: Minor;
	currency: string;
	memo: string | null;
	/** Keeps the same-day order; omitted means "now". */
	createdAt: Date | null;
}

export interface NormalizedCategoryGroup {
	ref: string;
	name: string;
	kind: CategoryGroupKind;
	sortOrder: number;
	isHidden: boolean;
	budgetingScope: BudgetingScope;
	flexBucket: FlexBucket;
	rollover: NormalizedRollover;
}

export interface NormalizedCategory {
	ref: string;
	groupRef: string;
	name: string;
	sortOrder: number;
	isHidden: boolean;
	notes: string | null;
	flexBucket: FlexBucket;
	rollover: NormalizedRollover;
	/** Set on a **Credit Card Payment Category**: the card it pays. */
	linkedAccountRef: string | null;
}

export interface NormalizedPayee {
	ref: string;
	name: string;
	autoCategoryRef: string | null;
	autoCategoryMode: PayeeAutoCategoryMode;
	isHidden: boolean;
}

export interface NormalizedTag {
	ref: string;
	name: string;
	color: TagColor;
	isArchived: boolean;
	sortOrder: number;
}

export interface NormalizedSplit {
	ref: string;
	categoryRef: string | null;
	payeeRef: string | null;
	/** A split transfer line: the counterpart transaction's ref. */
	transferRef: string | null;
	amount: Minor;
	memo: string | null;
	tagRefs: string[];
}

export interface NormalizedTransaction {
	ref: string;
	accountRef: string;
	date: Day;
	amount: Minor;
	payeeRef: string | null;
	categoryRef: string | null;
	memo: string | null;
	originalStatement: string | null;
	cleared: boolean;
	reconciled: boolean;
	/**
	 * The other side of a transfer. For a split transfer the counterpart
	 * points at the parent transaction, and the parent's split line points at
	 * the counterpart.
	 */
	transferRef: string | null;
	reviewStatus: ReviewStatus;
	reviewNote: string | null;
	isHidden: boolean;
	entryKind: EntryKind;
	/** File-import dedupe key, unique per account. Not an entity id. */
	importId: string | null;
	/** Bank Sync's provider id, unique per account. Not an OpenBudget id. */
	externalTransactionId: string | null;
	matchState: TransactionMatchState;
	matchedPreviousSnapshot: TransactionMatchSnapshot | null;
	/** What Unlink restores on an auto-paired transfer. */
	transferPairSnapshot: { categoryRef: string | null } | null;
	transferPairUnlinked: boolean;
	/** The **Scheduled Transaction** that posted this row, if any. */
	scheduleRef: string | null;
	/** Keeps the Register's same-day order; omitted means "now". */
	createdAt: Date | null;
	tagRefs: string[];
	/** Empty unless the transaction is split; lines sum to `amount`. */
	splits: NormalizedSplit[];
}

export interface NormalizedScheduledSplit {
	ref: string;
	categoryRef: string | null;
	payeeRef: string | null;
	/** A split transfer line: the account the line moves money to. */
	transferAccountRef: string | null;
	amount: Minor;
	memo: string | null;
	tagRefs: string[];
}

/**
 * A **Scheduled Transaction** with its lifecycle (`status`, `nextDate`,
 * `autoPost`) and the occurrence ledger: the dates it already posted, which
 * stop the lazy catch-up from posting them again.
 */
export interface NormalizedScheduledTransaction {
	ref: string;
	accountRef: string;
	transferAccountRef: string | null;
	frequency: ScheduleFrequency;
	intervalDays: number | null;
	nextDate: Day;
	endDate: Day | null;
	anchorDay: number | null;
	autoPost: boolean;
	status: ScheduleStatus;
	amount: Minor;
	payeeRef: string | null;
	categoryRef: string | null;
	memo: string | null;
	createdAt: Date | null;
	tagRefs: string[];
	splits: NormalizedScheduledSplit[];
	/** The recorded occurrences: posted, skipped, or linked to a transaction. */
	occurrences: NormalizedScheduleOccurrence[];
}

export interface NormalizedScheduleOccurrence {
	date: Day;
	status: ScheduledOccurrenceStatus;
	/** The transaction a `linked` occurrence points at; null once it was deleted. */
	linkedTransactionRef: string | null;
}

export interface NormalizedBalanceSnapshot {
	accountRef: string;
	date: Day;
	balance: Minor;
	source: AccountBalanceSnapshotSource;
	createdAt: Date | null;
}

export interface NormalizedAssignment {
	categoryRef: string;
	month: Month;
	assigned: Minor;
}

/**
 * A Forecast Mode plan target (`ForecastPlanTarget`) by ref: a Category, a
 * `By Group` Category Group, or the Budget's Flex Budget.
 */
export type NormalizedPlanTarget =
	| { kind: "category"; categoryRef: string }
	| { kind: "category_group"; groupRef: string }
	| { kind: "flex_budget" };

/**
 * `target` as a `ForecastPlanTarget`, its Category or group ref mapped
 * through `resolve` (to a new id on commit, or checked by validation).
 */
export function resolvePlanTarget(
	target: NormalizedPlanTarget,
	resolve: { category(ref: string): string; group(ref: string): string },
): ForecastPlanTarget {
	switch (target.kind) {
		case "category":
			return {
				kind: "category",
				categoryId: resolve.category(target.categoryRef),
			};
		case "category_group":
			return {
				kind: "category_group",
				groupId: resolve.group(target.groupRef),
			};
		case "flex_budget":
			return { kind: "flex_budget" };
	}
}

export interface NormalizedPlannedEntry {
	target: NormalizedPlanTarget;
	/** `month` overrides one month; `from` applies until the next `from`. */
	entryKind: ForecastPlanEntryKind;
	month: Month;
	amount: Minor;
}

export interface NormalizedRolloverMove {
	from: NormalizedPlanTarget;
	to: NormalizedPlanTarget;
	month: Month;
	/** Signed: taken from `from`'s Remaining, given to `to`'s. */
	amount: Minor;
}

export interface NormalizedRolloverReset {
	target: NormalizedPlanTarget;
	month: Month;
	/** Signed: the target's prior Rollover from `month`. */
	balance: Minor;
}

/** A **Target**'s definition on the Category it belongs to. */
export interface NormalizedTarget extends TargetDefinition {
	categoryRef: string;
}

export interface NormalizedTargetSnooze {
	categoryRef: string;
	month: Month;
}

export interface NormalizedSyncedTransactionTombstone {
	accountRef: string;
	provider: BankSyncProviderId;
	externalTransactionId: string;
}

/**
 * A **Transaction Rule**. Every Payee, Category, Tag and Account its
 * conditions and actions name (`listRuleReferences`) is a ref, which the
 * commit maps to the new id. A Needs Review Reviewer is a user, not a row, so
 * the commit makes it Anyone.
 */
export interface NormalizedTransactionRule {
	name: string;
	enabled: boolean;
	stopProcessing: boolean;
	conditions: RuleCondition[];
	actions: RuleActions;
	/** Needs Attention, as the source flagged it. */
	hasWarning: boolean;
	warningMessage: string | null;
}

export interface NormalizedFocusedView {
	name: string;
	categoryRefs: string[];
}

/** Maps a file's columns to transaction fields; it names no rows. */
export interface NormalizedImportMapping {
	name: string;
	fileType: ImportFileType;
	columnMap: Record<string, string>;
}

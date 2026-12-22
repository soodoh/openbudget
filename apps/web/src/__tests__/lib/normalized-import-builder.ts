import type { BudgetMode } from "@/lib/contracts/common";
import type {
	NormalizedAccount,
	NormalizedAssignment,
	NormalizedBalanceSnapshot,
	NormalizedBudget,
	NormalizedBudgetImport,
	NormalizedCategory,
	NormalizedCategoryGroup,
	NormalizedFocusedView,
	NormalizedImportMapping,
	NormalizedInvestmentHolding,
	NormalizedInvestmentTransaction,
	NormalizedPayee,
	NormalizedPlannedEntry,
	NormalizedRollover,
	NormalizedRolloverMove,
	NormalizedRolloverReset,
	NormalizedScheduledSplit,
	NormalizedScheduledTransaction,
	NormalizedScheduleOccurrence,
	NormalizedSplit,
	NormalizedTag,
	NormalizedTarget,
	NormalizedTargetSnooze,
	NormalizedTransaction,
	NormalizedTransactionRule,
} from "@/lib/migration/normalized-import";

/**
 * Test-only builders for the Migration Import IR. Every builder returns the
 * full IR type, so adding a required field to the budget, a new top-level
 * section, or a field on a row type that has a `make*` builder here is a type
 * error, and the PR has to give it a default. The one section that defaults to
 * `[]` and has no row builder (synced-transaction tombstones) doesn't get that
 * check on its row type.
 *
 * Row defaults point at the default account (`account-1`) and Category
 * (`category-1`) of `makeNormalizedImport`. A row that needs more (a Forecast
 * expense group, a card account, a Credit Card Payment Category) is given
 * those by the test through `accounts`, `categoryGroups` and `categories`.
 */

/** A Rollover that is switched off, as a Category without Rollover has it. */
export function makeRollover(
	overrides: Partial<NormalizedRollover> = {},
): NormalizedRollover {
	return {
		rolloverEnabled: false,
		rolloverConfigured: false,
		rolloverStartMonth: null,
		rolloverStartBalance: 0,
		rolloverDisabledFromMonth: null,
		rolloverEarlierPeriods: [],
		...overrides,
	};
}

export function makeAccount(
	overrides: Partial<NormalizedAccount> = {},
): NormalizedAccount {
	return {
		ref: "account-1",
		name: "Checking",
		type: "checking",
		onBudget: true,
		closed: false,
		notes: null,
		valuationMode: "holdings",
		cashSettlementBalance: 0,
		loanTerms: null,
		sortOrder: 0,
		sourceBalance: null,
		...overrides,
	};
}

export function makeCategoryGroup(
	overrides: Partial<NormalizedCategoryGroup> = {},
): NormalizedCategoryGroup {
	return {
		ref: "group-1",
		name: "Bills",
		kind: "expense",
		sortOrder: 0,
		isHidden: false,
		budgetingScope: "by_category",
		flexBucket: "flex",
		rollover: makeRollover(),
		...overrides,
	};
}

export function makeCategory(
	overrides: Partial<NormalizedCategory> = {},
): NormalizedCategory {
	return {
		ref: "category-1",
		groupRef: "group-1",
		name: "Rent",
		sortOrder: 0,
		isHidden: false,
		notes: null,
		flexBucket: "flex",
		rollover: makeRollover(),
		linkedAccountRef: null,
		...overrides,
	};
}

export function makePayee(
	overrides: Partial<NormalizedPayee> = {},
): NormalizedPayee {
	return {
		ref: "payee-1",
		name: "Landlord",
		autoCategoryRef: null,
		autoCategoryMode: "off",
		isHidden: false,
		...overrides,
	};
}

export function makeTag(overrides: Partial<NormalizedTag> = {}): NormalizedTag {
	return {
		ref: "tag-1",
		name: "Holiday",
		color: "blue",
		isArchived: false,
		sortOrder: 0,
		...overrides,
	};
}

export function makeSplit(
	overrides: Partial<NormalizedSplit> = {},
): NormalizedSplit {
	return {
		ref: "split-1",
		categoryRef: null,
		payeeRef: null,
		transferRef: null,
		amount: 0,
		memo: null,
		tagRefs: [],
		...overrides,
	};
}

export function makeTransaction(
	overrides: Partial<NormalizedTransaction> = {},
): NormalizedTransaction {
	return {
		ref: "transaction-1",
		accountRef: "account-1",
		date: "2025-01-15",
		amount: -1000,
		payeeRef: null,
		categoryRef: null,
		memo: null,
		originalStatement: null,
		cleared: false,
		reconciled: false,
		transferRef: null,
		reviewStatus: "reviewed",
		reviewNote: null,
		isHidden: false,
		entryKind: "normal",
		importId: null,
		externalTransactionId: null,
		matchState: "none",
		matchedPreviousSnapshot: null,
		transferPairSnapshot: null,
		transferPairUnlinked: false,
		scheduleRef: null,
		createdAt: null,
		tagRefs: [],
		splits: [],
		...overrides,
	};
}

export function makeAssignment(
	overrides: Partial<NormalizedAssignment> = {},
): NormalizedAssignment {
	return {
		categoryRef: "category-1",
		month: "2025-01",
		assigned: 100,
		...overrides,
	};
}

export function makeScheduleOccurrence(
	overrides: Partial<NormalizedScheduleOccurrence> = {},
): NormalizedScheduleOccurrence {
	return {
		date: "2025-01-01",
		status: "posted",
		linkedTransactionRef: null,
		...overrides,
	};
}

export function makeScheduledSplit(
	overrides: Partial<NormalizedScheduledSplit> = {},
): NormalizedScheduledSplit {
	return {
		ref: "scheduled-split-1",
		categoryRef: "category-1",
		payeeRef: null,
		transferAccountRef: null,
		amount: -1000,
		memo: null,
		tagRefs: [],
		...overrides,
	};
}

/** An active monthly schedule with no splits and no recorded occurrences. */
export function makeScheduledTransaction(
	overrides: Partial<NormalizedScheduledTransaction> = {},
): NormalizedScheduledTransaction {
	return {
		ref: "schedule-1",
		accountRef: "account-1",
		transferAccountRef: null,
		frequency: "monthly",
		intervalDays: null,
		nextDate: "2025-02-01",
		endDate: null,
		anchorDay: null,
		autoPost: false,
		status: "active",
		amount: -1000,
		payeeRef: null,
		categoryRef: "category-1",
		memo: null,
		createdAt: null,
		tagRefs: [],
		splits: [],
		occurrences: [],
		...overrides,
	};
}

export function makeBalanceSnapshot(
	overrides: Partial<NormalizedBalanceSnapshot> = {},
): NormalizedBalanceSnapshot {
	return {
		accountRef: "account-1",
		date: "2025-01-31",
		balance: 10_000,
		source: "manual",
		createdAt: null,
		...overrides,
	};
}

/** Ten manually priced shares; needs an Investment Account as `account-1`. */
export function makeInvestmentHolding(
	overrides: Partial<NormalizedInvestmentHolding> = {},
): NormalizedInvestmentHolding {
	return {
		ref: "holding-1",
		accountRef: "account-1",
		symbol: "ACME",
		name: "Acme Corp",
		assetClass: "us_equity",
		quantity: "10",
		averageCostBasis: 10_000,
		quoteCurrency: "USD",
		pricingSource: "manual",
		manualPrice: 12_000,
		externalHoldingId: null,
		...overrides,
	};
}

/** A buy of ten shares of the default Holding. */
export function makeInvestmentTransaction(
	overrides: Partial<NormalizedInvestmentTransaction> = {},
): NormalizedInvestmentTransaction {
	return {
		accountRef: "account-1",
		holdingRef: "holding-1",
		date: "2025-01-15",
		kind: "buy",
		quantity: "10",
		unitPrice: 10_000,
		totalAmount: 100_000,
		fees: 0,
		currency: "USD",
		memo: null,
		createdAt: null,
		...overrides,
	};
}

/** A one-month Planned override on the default Category (Forecast Mode). */
export function makePlannedEntry(
	overrides: Partial<NormalizedPlannedEntry> = {},
): NormalizedPlannedEntry {
	return {
		target: { kind: "category", categoryRef: "category-1" },
		entryKind: "month",
		month: "2025-01",
		amount: 100,
		...overrides,
	};
}

/** Moves Rollover from the default Category to the Flex Budget (Forecast Mode). */
export function makeRolloverMove(
	overrides: Partial<NormalizedRolloverMove> = {},
): NormalizedRolloverMove {
	return {
		from: { kind: "category", categoryRef: "category-1" },
		to: { kind: "flex_budget" },
		month: "2025-01",
		amount: 100,
		...overrides,
	};
}

/** Resets the default Category's Rollover (Forecast Mode). */
export function makeRolloverReset(
	overrides: Partial<NormalizedRolloverReset> = {},
): NormalizedRolloverReset {
	return {
		target: { kind: "category", categoryRef: "category-1" },
		month: "2025-01",
		balance: 0,
		...overrides,
	};
}

/** A monthly "set aside" Target on the default Category (Zero-Based Mode). */
export function makeTarget(
	overrides: Partial<NormalizedTarget> = {},
): NormalizedTarget {
	return {
		categoryRef: "category-1",
		cadence: "monthly",
		rolloverBehavior: "set_aside",
		amount: 500,
		dayOfWeek: null,
		dayOfMonth: null,
		intervalCount: null,
		intervalUnit: null,
		targetDate: null,
		startMonth: null,
		nextResetDate: null,
		legacyType: null,
		monthlyContribution: null,
		...overrides,
	};
}

export function makeTargetSnooze(
	overrides: Partial<NormalizedTargetSnooze> = {},
): NormalizedTargetSnooze {
	return {
		categoryRef: "category-1",
		month: "2025-01",
		...overrides,
	};
}

export function makeTransactionRule(
	overrides: Partial<NormalizedTransactionRule> = {},
): NormalizedTransactionRule {
	return {
		name: "Rent",
		enabled: true,
		stopProcessing: false,
		conditions: [
			{
				field: "originalStatement",
				enabled: true,
				operator: "contains",
				value: "RENT",
			},
		],
		actions: {
			classification: { type: "setCategory", categoryId: "category-1" },
			addTagIds: [],
			removeTagIds: [],
		},
		hasWarning: false,
		warningMessage: null,
		...overrides,
	};
}

export function makeFocusedView(
	overrides: Partial<NormalizedFocusedView> = {},
): NormalizedFocusedView {
	return {
		name: "Bills only",
		categoryRefs: ["category-1"],
		...overrides,
	};
}

export function makeImportMapping(
	overrides: Partial<NormalizedImportMapping> = {},
): NormalizedImportMapping {
	return {
		name: "Bank CSV",
		fileType: "csv",
		columnMap: { date: "Date", amount: "Amount" },
		...overrides,
	};
}

export interface NormalizedImportOverrides
	extends Partial<Omit<NormalizedBudgetImport, "budget">> {
	/** Shorthand for `budget.mode`; `budget.mode` wins if both are given. */
	mode?: BudgetMode;
	/** Shallow overrides of the Budget's own settings. */
	budget?: Partial<NormalizedBudget>;
}

/**
 * A minimal valid IR: one account, one Category Group and one Category, every
 * other section empty. It validates with no problems in both Budget Modes.
 * Top-level sections in `overrides` replace the defaults (they don't merge),
 * so a test that overrides `categories` must keep them pointing at a Category
 * Group.
 */
export function makeNormalizedImport(
	overrides: NormalizedImportOverrides = {},
): NormalizedBudgetImport {
	const { mode = "zero_based", budget, ...sections } = overrides;
	return {
		budget: {
			name: "Imported Budget",
			currency: "USD",
			mode,
			timezone: "UTC",
			referenceMonthlyIncome: null,
			// What a fresh Budget of either mode stores; Zero-Based always does.
			forecastLayout: "flex",
			flexLayoutInitialized: false,
			flexBudgetRollover: makeRollover(),
			...budget,
		},
		accounts: [makeAccount()],
		categoryGroups: [makeCategoryGroup()],
		categories: [makeCategory()],
		payees: [],
		tags: [],
		transactions: [],
		assignments: [],
		plannedEntries: [],
		rolloverMoves: [],
		rolloverResets: [],
		targets: [],
		targetSnoozes: [],
		scheduledTransactions: [],
		balanceSnapshots: [],
		investmentHoldings: [],
		investmentTransactions: [],
		syncedTransactionTombstones: [],
		transactionRules: [],
		focusedViews: [],
		importMappings: [],
		...sections,
	};
}

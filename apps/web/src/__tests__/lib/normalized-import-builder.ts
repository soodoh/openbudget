import type { BudgetMode } from "@/lib/contracts/common";
import type {
	NormalizedAccount,
	NormalizedAssignment,
	NormalizedBudget,
	NormalizedBudgetImport,
	NormalizedCategory,
	NormalizedCategoryGroup,
	NormalizedPayee,
	NormalizedRollover,
	NormalizedSplit,
	NormalizedTag,
	NormalizedTransaction,
} from "@/lib/migration/normalized-import";

/**
 * Test-only builders for the Migration Import IR. Every builder returns the
 * full IR type, so adding a required field to the budget, a new top-level
 * section, or a field on a row type that has a `make*` builder here is a type
 * error, and the PR has to give it a default. Sections that default to `[]`
 * and have no row builder (planned entries, rollover moves and resets,
 * targets, snoozes, scheduled transactions, balance snapshots, tombstones)
 * don't get that check on their row types.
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
			forecastLayout: "category",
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
		syncedTransactionTombstones: [],
		transactionRules: [],
		focusedViews: [],
		importMappings: [],
		...sections,
	};
}

export type Minor = number;
export type Month = string;
export type Day = string;
export const BUDGET_ROLES = ["owner", "editor", "viewer"] as const;
export type BudgetRole = (typeof BUDGET_ROLES)[number];
export const BUDGET_ROLE_LABELS: Record<BudgetRole, string> = {
	owner: "Owner",
	editor: "Editor",
	viewer: "Viewer",
};

/** Roles a Shareable Invite Link can grant; an Owner is added directly. */
export const INVITE_ROLES = ["editor", "viewer"] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];
export const INVITE_ROLE_LABELS: Record<InviteRole, string> = {
	editor: BUDGET_ROLE_LABELS.editor,
	viewer: BUDGET_ROLE_LABELS.viewer,
};

/** A Shareable Invite Link stays redeemable for 14 days. */
export const INVITE_LIFETIME_DAYS = 14;

/** List filter sentinel for rows whose Reviewer is Anyone (`reviewerId IS NULL`). */
export const UNASSIGNED_REVIEWER_FILTER = "none" as const;

/** List filter sentinel for rows or accounts attributed to Shared (`attributedUserId IS NULL`). */
export const SHARED_ATTRIBUTION_FILTER = "shared" as const;

/** Canonical per-Budget Review Queue auto-flag and attribution defaults. */
export const DEFAULT_BUDGET_COLLABORATION_SETTINGS = {
	showAttributionOnSolo: false,
	autoFlagImported: true,
	autoFlagScheduled: true,
	autoFlagUncategorized: true,
	autoAssignReviewerFromAttribution: false,
} as const;

export const COLLABORATION_SETTING_KEYS = [
	"showAttributionOnSolo",
	"autoFlagImported",
	"autoFlagScheduled",
	"autoFlagUncategorized",
	"autoAssignReviewerFromAttribution",
] as const satisfies readonly (keyof typeof DEFAULT_BUDGET_COLLABORATION_SETTINGS)[];
export type CollaborationSettingKey =
	(typeof COLLABORATION_SETTING_KEYS)[number];

export const AVATAR_MODES = [
	"initials_color",
	"emoji",
	"uploaded_image",
] as const;
export type AvatarMode = (typeof AVATAR_MODES)[number];

export const BUDGET_MOVE_KINDS = ["assign", "move", "auto_assign"] as const;
export type BudgetMoveKind = (typeof BUDGET_MOVE_KINDS)[number];
export const AUTO_ASSIGN_STRATEGIES = [
	"underfunded",
	"reduce_overfunding",
	"assigned_last_month",
	"spent_last_month",
	"average_assigned",
	"average_spent",
	"reset_assigned",
	"reset_available",
] as const;
export type AutoAssignStrategy = (typeof AUTO_ASSIGN_STRATEGIES)[number];
export const AUTO_ASSIGN_STRATEGY_LABELS: Record<AutoAssignStrategy, string> = {
	underfunded: "Underfunded",
	reduce_overfunding: "Reduce Overfunding",
	assigned_last_month: "Assigned Last Month",
	spent_last_month: "Spent Last Month",
	average_assigned: "Average Assigned",
	average_spent: "Average Spent",
	reset_assigned: "Reset Assigned",
	reset_available: "Reset Available",
};
export const BUILT_IN_FOCUSED_VIEWS = [
	"all",
	"underfunded",
	"overfunded",
	"snoozed",
	"overspent",
	"money_available",
] as const;
export type BuiltInFocusedView = (typeof BUILT_IN_FOCUSED_VIEWS)[number];
export const BUILT_IN_FOCUSED_VIEW_LABELS: Record<BuiltInFocusedView, string> =
	{
		all: "All",
		underfunded: "Underfunded",
		overfunded: "Overfunded",
		snoozed: "Snoozed",
		overspent: "Overspent",
		money_available: "Money Available",
	};

export const FORECAST_BUILT_IN_FOCUSED_VIEWS = [
	"all",
	"overspent",
	"under_budget",
] as const;
export type ForecastBuiltInFocusedView =
	(typeof FORECAST_BUILT_IN_FOCUSED_VIEWS)[number];
export const FORECAST_BUILT_IN_FOCUSED_VIEW_LABELS: Record<
	ForecastBuiltInFocusedView,
	string
> = {
	all: "All",
	overspent: "Overspent",
	under_budget: "Under Budget",
};

export const FORECAST_CALENDAR_HORIZONS = ["monthly", "yearly"] as const;
export type ForecastCalendarHorizon =
	(typeof FORECAST_CALENDAR_HORIZONS)[number];
export const FORECAST_CALENDAR_HORIZON_LABELS: Record<
	ForecastCalendarHorizon,
	string
> = {
	monthly: "Monthly",
	yearly: "Yearly",
};

export const FORECAST_ANNUAL_TOTAL_MODES = [
	"projected_actual",
	"full_year_planned",
] as const;
export type ForecastAnnualTotalMode =
	(typeof FORECAST_ANNUAL_TOTAL_MODES)[number];
export const FORECAST_ANNUAL_TOTAL_MODE_LABELS: Record<
	ForecastAnnualTotalMode,
	string
> = {
	projected_actual: "Projected Actual",
	full_year_planned: "Full-Year Planned",
};

export type CategoryPlanStatus =
	"none" | "funded" | "underfunded" | "overspent" | "upcoming_shortfall";

export const AVAILABLE_STATUS_LABELS: Record<
	Exclude<CategoryPlanStatus, "none"> | "credit_overspending" | "snoozed",
	string
> = {
	funded: "funded",
	underfunded: "underfunded",
	upcoming_shortfall: "upcoming shortfall",
	overspent: "overspent",
	credit_overspending: "credit overspending",
	snoozed: "snoozed",
};

export const BUDGET_MODES = ["zero_based", "forecast"] as const;
export type BudgetMode = (typeof BUDGET_MODES)[number];
export const BUDGET_MODE_LABELS: Record<BudgetMode, string> = {
	zero_based: "Zero-Based Mode",
	forecast: "Forecast Mode",
};
/** Targets that can hold a Forecast Mode **Planned** amount. */
export const FORECAST_PLAN_TARGET_KINDS = [
	"category",
	"category_group",
	"flex_budget",
] as const;
export type ForecastPlanTargetKind =
	(typeof FORECAST_PLAN_TARGET_KINDS)[number];
/**
 * How a stored **Planned** entry applies: `month` is an explicit single-month
 * override; `from` is an indefinite effective-from value.
 */
export const FORECAST_PLAN_ENTRY_KINDS = ["month", "from"] as const;
export type ForecastPlanEntryKind = (typeof FORECAST_PLAN_ENTRY_KINDS)[number];
/** A **Forecast Layout**: a reversible, non-destructive planning view. */
export const FORECAST_LAYOUTS = ["flex", "category"] as const;
export type ForecastLayout = (typeof FORECAST_LAYOUTS)[number];
export const FORECAST_LAYOUT_LABELS: Record<ForecastLayout, string> = {
	flex: "Flex Layout",
	category: "Category Layout",
};
/** The **Flex Bucket** an expense Category is grouped into in Flex Layout. */
export const FLEX_BUCKETS = ["fixed", "non_monthly", "flex"] as const;
export type FlexBucket = (typeof FLEX_BUCKETS)[number];
export const FLEX_BUCKET_LABELS: Record<FlexBucket, string> = {
	fixed: "Fixed",
	non_monthly: "Non-Monthly",
	flex: "Flex",
};
/**
 * How an expense Category Group plans in Forecast Mode: `by_group`
 * (**Group-Level Budgeting**) plans the group as one unit with its own
 * **Planned** amount and **Flex Bucket**, suspending its Categories' own.
 */
export const BUDGETING_SCOPES = ["by_category", "by_group"] as const;
export type BudgetingScope = (typeof BUDGETING_SCOPES)[number];
export const BUDGETING_SCOPE_LABELS: Record<BudgetingScope, string> = {
	by_category: "By Category",
	by_group: "By Group",
};
/** Where a Quick-Fill takes each row's proposed **Planned** amount from. */
export const FORECAST_QUICK_FILL_SOURCES = [
	"last_month_planned",
	"last_month_actual",
	"three_month_average_actual",
	"scheduled_transactions",
] as const;
export type ForecastQuickFillSource =
	(typeof FORECAST_QUICK_FILL_SOURCES)[number];
export const FORECAST_QUICK_FILL_SOURCE_LABELS: Record<
	ForecastQuickFillSource,
	string
> = {
	last_month_planned: "Last month's Planned",
	last_month_actual: "Last month's Actual",
	three_month_average_actual: "3-month average Actual",
	scheduled_transactions: "Scheduled Transactions",
};
export const UNCATEGORIZED_TRANSACTION_LABELS: Record<BudgetMode, string> = {
	zero_based: "Ready to Assign",
	forecast: "Uncategorized",
};

/** Label for an empty Category: transfers show "Uncategorized", and non-transfers follow the Budget Mode. */
export function nullCategoryLabel(
	{ transferAccountId }: { transferAccountId: string | null | undefined },
	budgetMode: BudgetMode,
): string {
	return transferAccountId
		? "Uncategorized"
		: UNCATEGORIZED_TRANSACTION_LABELS[budgetMode];
}

export function isCrossBoundaryTransfer(
	source: { onBudget: boolean },
	destination: { onBudget: boolean },
): boolean {
	return source.onBudget !== destination.onBudget;
}

export function isOpenTransferDestination(
	sourceId: string | undefined,
	destination: { id: string; closed: boolean } | undefined,
): boolean {
	return Boolean(
		destination && !destination.closed && destination.id !== sourceId,
	);
}

export function crossBoundaryTransferRequiresCategory(
	mode: BudgetMode,
): boolean {
	return mode === "zero_based";
}

/**
 * How a Scheduled Transaction (or one of its splits) treats its Category given
 * its transfer: `drop` for same-side transfers (no Category), `required` for
 * cross-boundary transfers where the Budget Mode demands one, otherwise
 * `optional`. `destination` is `null` for non-transfers.
 */
export type ScheduledTransferCategoryRule = "drop" | "required" | "optional";

export function scheduledTransferCategoryRule(
	source: { onBudget: boolean },
	destination: { onBudget: boolean } | null | undefined,
	mode: BudgetMode,
): ScheduledTransferCategoryRule {
	if (!destination) return "optional";
	if (!isCrossBoundaryTransfer(source, destination)) return "drop";
	return crossBoundaryTransferRequiresCategory(mode) ? "required" : "optional";
}

export const TRANSACTION_HIDE_ACTION_LABELS: Record<BudgetMode, string> = {
	zero_based: "Hide from reports",
	forecast: "Hide from budget & reports",
};
export const TRANSACTION_UNHIDE_ACTION_LABELS: Record<BudgetMode, string> = {
	zero_based: "Show in reports",
	forecast: "Show in budget & reports",
};
export const TRANSACTION_HIDDEN_BADGE_LABELS: Record<BudgetMode, string> = {
	zero_based: "Hidden from reports",
	forecast: "Hidden from budget & reports",
};
export function formatHiddenTransactionsChipLabel(
	count: number,
	mode: BudgetMode,
	showing: boolean,
): string {
	const action = showing ? "Hide" : "Show";
	if (mode === "zero_based") {
		return `${count} hidden from reports — ${action}`;
	}
	return `${count} hidden — ${action}`;
}
export const CATEGORY_GROUP_KINDS = [
	"expense",
	"income",
	"cc_payment",
] as const;
export type CategoryGroupKind = (typeof CATEGORY_GROUP_KINDS)[number];
export const CATEGORY_GROUP_KIND_LABELS: Record<CategoryGroupKind, string> = {
	income: "Income",
	expense: "Expense",
	cc_payment: "Credit Card Payments",
};
export const BUDGET_ACCOUNT_TYPES = [
	"checking",
	"savings",
	"cash",
	"credit_card",
] as const;
export type BudgetAccountType = (typeof BUDGET_ACCOUNT_TYPES)[number];

export const TRACKING_ACCOUNT_TYPES = [
	"real_estate",
	"vehicle",
	"valuable",
	"other_asset",
	"other_liability",
] as const;
export type TrackingAccountType = (typeof TRACKING_ACCOUNT_TYPES)[number];

export const INVESTMENT_ACCOUNT_TYPES = [
	"inv_brokerage",
	"inv_401k_403b",
	"inv_ira",
	"inv_hsa",
	"inv_529",
	"inv_crypto",
	"inv_other",
] as const;
export type InvestmentAccountType = (typeof INVESTMENT_ACCOUNT_TYPES)[number];

export const LOAN_ACCOUNT_TYPES = [
	"loan_mortgage",
	"loan_auto",
	"loan_student",
	"loan_personal",
	"loan_medical",
	"loan_other_debt",
] as const;
export type LoanAccountType = (typeof LOAN_ACCOUNT_TYPES)[number];

export const ACCOUNT_TYPES = [
	...BUDGET_ACCOUNT_TYPES,
	...TRACKING_ACCOUNT_TYPES,
	...INVESTMENT_ACCOUNT_TYPES,
	...LOAN_ACCOUNT_TYPES,
] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
	checking: "Checking",
	savings: "Savings",
	cash: "Cash",
	credit_card: "Credit Card",
	real_estate: "Real Estate",
	vehicle: "Vehicle",
	valuable: "Valuable",
	other_asset: "Other Asset",
	other_liability: "Other Liability",
	inv_brokerage: "Brokerage",
	inv_401k_403b: "401(k) / 403(b)",
	inv_ira: "IRA",
	inv_hsa: "HSA",
	inv_529: "529 Plan",
	inv_crypto: "Crypto",
	inv_other: "Other Investment",
	loan_mortgage: "Mortgage",
	loan_auto: "Auto Loan",
	loan_student: "Student Loan",
	loan_personal: "Personal Loan",
	loan_medical: "Medical Debt",
	loan_other_debt: "Other Debt",
};

export function isTrackingAccountType(
	value: unknown,
): value is TrackingAccountType {
	return (
		typeof value === "string" &&
		(TRACKING_ACCOUNT_TYPES as readonly string[]).includes(value)
	);
}

export function isInvestmentAccountType(
	value: unknown,
): value is InvestmentAccountType {
	return (
		typeof value === "string" &&
		(INVESTMENT_ACCOUNT_TYPES as readonly string[]).includes(value)
	);
}

export function isLoanAccountType(value: unknown): value is LoanAccountType {
	return (
		typeof value === "string" &&
		(LOAN_ACCOUNT_TYPES as readonly string[]).includes(value)
	);
}

export type OffBudgetOnlyAccountType =
	TrackingAccountType | InvestmentAccountType | LoanAccountType;

export function isOffBudgetOnlyAccountType(
	value: unknown,
): value is OffBudgetOnlyAccountType {
	return (
		isTrackingAccountType(value) ||
		isInvestmentAccountType(value) ||
		isLoanAccountType(value)
	);
}

/**
 * Shared off-budget invariant for account creation, updates, and Migration
 * Import validation. Returns the refusal reason, or `null` when allowed.
 */
export function accountOnBudgetRefusal(
	type: AccountType,
	onBudget: boolean,
): string | null {
	if (!onBudget) return null;
	if (isTrackingAccountType(type))
		return "Tracking accounts must be off-budget";
	if (isInvestmentAccountType(type))
		return "Investment accounts must be off-budget";
	if (isLoanAccountType(type)) return "Loan Accounts must be off-budget";
	return null;
}

export const DEFAULT_INVESTMENT_VALUATION_MODE: InvestmentValuationMode =
	"holdings";
export const DEFAULT_CASH_SETTLEMENT_BALANCE: Minor = 0;

export const ACCOUNT_INVESTMENT_SETTINGS_REFUSAL_MESSAGE =
	"Valuation mode and cash settlement balance apply only to investment accounts";
export const CASH_SETTLEMENT_BALANCE_INVALID_MESSAGE =
	"Cash settlement balance must be an integer minor amount";

/**
 * Shared invariant for `valuationMode` and `cashSettlementBalance` on an
 * account: validates integer minor units and refuses non-default investment
 * settings on non-investment accounts, while permitting the default
 * `"holdings"` / `0` values exported on non-investment backup rows.
 */
export function accountInvestmentSettingsRefusal(
	type: AccountType,
	settings: {
		valuationMode?: InvestmentValuationMode;
		cashSettlementBalance?: Minor;
	},
): string | null {
	const { valuationMode, cashSettlementBalance } = settings;
	if (
		cashSettlementBalance !== undefined &&
		!isValidMinor(cashSettlementBalance)
	) {
		return CASH_SETTLEMENT_BALANCE_INVALID_MESSAGE;
	}
	if (isInvestmentAccountType(type)) return null;
	if (
		(valuationMode !== undefined &&
			valuationMode !== DEFAULT_INVESTMENT_VALUATION_MODE) ||
		(cashSettlementBalance !== undefined &&
			cashSettlementBalance !== DEFAULT_CASH_SETTLEMENT_BALANCE)
	) {
		return ACCOUNT_INVESTMENT_SETTINGS_REFUSAL_MESSAGE;
	}
	return null;
}

export function accountClassificationLabel(account: {
	onBudget: boolean;
	type: AccountType;
}): string {
	if (account.onBudget) return "On-Budget";
	if (isInvestmentAccountType(account.type)) return "Investment";
	if (isLoanAccountType(account.type)) return "Loan";
	return "Tracking";
}

export function offBudgetSubtypeFieldLabel(type: AccountType): string {
	if (isInvestmentAccountType(type)) return "Investment Account Subtype";
	if (isLoanAccountType(type)) return "Loan Account Subtype";
	return "Tracking Account Subtype";
}

export function isBudgetAccountType(
	value: unknown,
): value is BudgetAccountType {
	return (
		typeof value === "string" &&
		(BUDGET_ACCOUNT_TYPES as readonly string[]).includes(value)
	);
}

/** How an Investment Account calculates its live working balance. */
export const INVESTMENT_VALUATION_MODES = ["holdings", "balance_only"] as const;
export type InvestmentValuationMode =
	(typeof INVESTMENT_VALUATION_MODES)[number];
export const INVESTMENT_VALUATION_MODE_LABELS: Record<
	InvestmentValuationMode,
	string
> = {
	holdings: "Holdings",
	balance_only: "Balance Only",
};

export const INVESTMENT_ASSET_CLASSES = [
	"us_equity",
	"intl_equity",
	"fixed_income",
	"cash_equiv",
	"crypto",
	"real_estate",
	"commodity",
	"other",
] as const;
export type InvestmentAssetClass = (typeof INVESTMENT_ASSET_CLASSES)[number];
export const INVESTMENT_ASSET_CLASS_LABELS: Record<
	InvestmentAssetClass,
	string
> = {
	us_equity: "US Equity",
	intl_equity: "International Equity",
	fixed_income: "Fixed Income",
	cash_equiv: "Cash & Equivalents",
	crypto: "Cryptocurrency",
	real_estate: "Real Estate",
	commodity: "Commodity",
	other: "Other",
};

export const HOLDING_PRICING_SOURCES = ["market", "manual"] as const;
export type HoldingPricingSource = (typeof HOLDING_PRICING_SOURCES)[number];
export const HOLDING_PRICING_SOURCE_LABELS: Record<
	HoldingPricingSource,
	string
> = {
	market: "Market Price",
	manual: "Manual Price",
};

/** What an off-budget **Investment Transaction** records. */
export const INVESTMENT_TRANSACTION_KINDS = [
	"buy",
	"sell",
	"dividend",
	"interest",
	"contribution",
	"withdrawal",
	"split",
] as const;
export type InvestmentTransactionKind =
	(typeof INVESTMENT_TRANSACTION_KINDS)[number];
export const INVESTMENT_TRANSACTION_KIND_LABELS: Record<
	InvestmentTransactionKind,
	string
> = {
	buy: "Buy",
	sell: "Sell",
	dividend: "Dividend",
	interest: "Interest",
	contribution: "Contribution",
	withdrawal: "Withdrawal",
	split: "Split",
};

/** How an Investment Transaction kind changes its Holding. */
export type InvestmentHoldingEffect = "buy" | "sell" | "split";

/**
 * What each Investment Transaction kind carries and does. The one rule set
 * behind input validation, the transaction engine, the service and the UI.
 */
export interface InvestmentTransactionKindTraits {
	/** Whether the entry names a Holding. */
	holding: "required" | "optional" | "none";
	/** The decimal `quantity` it carries: shares, a split factor, or none. */
	quantity: "shares" | "split_factor" | null;
	/** Carries a per-unit price; its total is `quantity * unitPrice`. */
	unitPrice: boolean;
	/** Carries a client-entered `totalAmount`. */
	amount: boolean;
	/** Carries fees. */
	fees: boolean;
	/** The change it makes to its Holding, if any. */
	holdingEffect: InvestmentHoldingEffect | null;
	/**
	 * Direction of cash settlement movement: an inflow brings in
	 * `total - fees`, an outflow pays `total + fees`.
	 */
	cash: "inflow" | "outflow" | null;
	/** Whether the user may record it without moving cash settlement. */
	cashSettlementOptional: boolean;
}

export const INVESTMENT_TRANSACTION_KIND_TRAITS: Record<
	InvestmentTransactionKind,
	InvestmentTransactionKindTraits
> = {
	buy: {
		holding: "required",
		quantity: "shares",
		unitPrice: true,
		amount: false,
		fees: true,
		holdingEffect: "buy",
		cash: "outflow",
		cashSettlementOptional: true,
	},
	sell: {
		holding: "required",
		quantity: "shares",
		unitPrice: true,
		amount: false,
		fees: true,
		holdingEffect: "sell",
		cash: "inflow",
		cashSettlementOptional: true,
	},
	split: {
		holding: "required",
		quantity: "split_factor",
		unitPrice: false,
		amount: false,
		fees: false,
		holdingEffect: "split",
		cash: null,
		cashSettlementOptional: false,
	},
	dividend: {
		holding: "optional",
		quantity: null,
		unitPrice: false,
		amount: true,
		fees: true,
		holdingEffect: null,
		cash: "inflow",
		cashSettlementOptional: true,
	},
	interest: {
		holding: "optional",
		quantity: null,
		unitPrice: false,
		amount: true,
		fees: true,
		holdingEffect: null,
		cash: "inflow",
		cashSettlementOptional: true,
	},
	contribution: {
		holding: "none",
		quantity: null,
		unitPrice: false,
		amount: true,
		fees: true,
		holdingEffect: null,
		cash: "inflow",
		cashSettlementOptional: false,
	},
	withdrawal: {
		holding: "none",
		quantity: null,
		unitPrice: false,
		amount: true,
		fees: true,
		holdingEffect: null,
		cash: "outflow",
		cashSettlementOptional: false,
	},
};

/**
 * Whether recording a kind moves the cash settlement balance, given the
 * user's choice for kinds where settlement is optional.
 */
export function investmentTransactionMovesCash(
	kind: InvestmentTransactionKind,
	adjustCashSettlement: boolean,
): boolean {
	const traits = INVESTMENT_TRANSACTION_KIND_TRAITS[kind];
	if (traits.cash === null) return false;
	return traits.cashSettlementOptional ? adjustCashSettlement : true;
}

const ISO_CURRENCY_CODES: ReadonlySet<string> = new Set(
	typeof Intl.supportedValuesOf === "function"
		? Intl.supportedValuesOf("currency")
		: [],
);

/** Whether `value` is an ISO 4217 currency code known to the runtime. */
export function isIsoCurrencyCode(value: unknown): value is string {
	return (
		typeof value === "string" &&
		/^[A-Z]{3}$/.test(value) &&
		(ISO_CURRENCY_CODES.size === 0 || ISO_CURRENCY_CODES.has(value))
	);
}

/** Where a cached FX rate came from (`fx_rate_cache.source`). */
export const FX_RATE_SOURCES = ["frankfurter", "exchangerate_api"] as const;
export type FxRateSource = (typeof FX_RATE_SOURCES)[number];

/** Security price feeds a **Budget** brings its own API key for. */
export const MARKET_DATA_PROVIDERS = [
	"tiingo",
	"twelve_data",
	"coingecko_demo",
] as const;
export type MarketDataProviderId = (typeof MARKET_DATA_PROVIDERS)[number];
export const MARKET_DATA_PROVIDER_LABELS: Record<MarketDataProviderId, string> =
	{
		tiingo: "Tiingo",
		twelve_data: "Twelve Data",
		coingecko_demo: "CoinGecko Demo",
	};

export function isMarketDataProvider(
	value: unknown,
): value is MarketDataProviderId {
	return (
		typeof value === "string" &&
		(MARKET_DATA_PROVIDERS as readonly string[]).includes(value)
	);
}

/** What a market symbol names, so a stock and a coin can share a ticker. */
export const ASSET_KINDS = ["equity", "crypto"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

/** The kind of symbol each provider prices. */
export const MARKET_DATA_PROVIDER_ASSET_KINDS: Record<
	MarketDataProviderId,
	AssetKind
> = {
	tiingo: "equity",
	twelve_data: "equity",
	coingecko_demo: "crypto",
};

/** A Holding's symbol is a coin when its asset class is Cryptocurrency. */
export function assetKindForAssetClass(
	assetClass: InvestmentAssetClass,
): AssetKind {
	return assetClass === "crypto" ? "crypto" : "equity";
}

export const ACCOUNT_BALANCE_SNAPSHOT_SOURCES = [
	"manual",
	"csv",
	"sync",
	"valuation",
	"migration",
] as const;
export type AccountBalanceSnapshotSource =
	(typeof ACCOUNT_BALANCE_SNAPSHOT_SOURCES)[number];

export const ACCOUNT_BALANCE_SNAPSHOT_SOURCE_LABELS: Record<
	AccountBalanceSnapshotSource,
	string
> = {
	manual: "Manual",
	csv: "CSV Import",
	sync: "Bank Sync",
	valuation: "Valuation",
	migration: "Migration",
};

export function isValidAccountBalanceSnapshotSource(
	value: unknown,
): value is AccountBalanceSnapshotSource {
	return (
		typeof value === "string" &&
		(ACCOUNT_BALANCE_SNAPSHOT_SOURCES as readonly string[]).includes(value)
	);
}
export const ENTRY_KINDS = ["normal", "opening", "adjustment"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];
export const ENTRY_KIND_LABELS: Record<EntryKind, string> = {
	normal: "Regular transaction",
	opening: "Opening balance",
	adjustment: "Reconciliation adjustment",
};

export const MAX_BULK_TRANSACTION_IDS = 400;
export const DUPLICATE_ENTRY_KIND_FORBIDDEN =
	"Opening balance and reconciliation adjustment transactions cannot be duplicated.";

export const MOVE_ENTRY_KIND_FORBIDDEN =
	"Opening balance and reconciliation adjustment transactions cannot be moved";

export function canMoveEntryKind(entryKind: EntryKind): boolean {
	return entryKind === "normal";
}

export function isMoveDestination(
	account: { id: string; closed: boolean },
	sourceAccountIds: ReadonlySet<string>,
): boolean {
	return !account.closed && !sourceAccountIds.has(account.id);
}

/**
 * Whether Net Worth counts an account on `day`: a closed one counts on the days
 * before it closed, and not on or after that date.
 */
export function countsInNetWorth(
	{ closedDate }: { closedDate: string | null },
	day: string,
): boolean {
	return closedDate === null || day < closedDate;
}

export function canDuplicateEntryKind(entryKind: EntryKind): boolean {
	return entryKind === "normal";
}

/** Case-insensitive identity of a Payee name, used for lookup and collisions. */
export function foldPayeeName(name: string): string {
	return name.trim().toLocaleLowerCase();
}

/**
 * Payees the ledger resolves by exact name when posting opening balances,
 * reconciliation adjustments and Loan Account interest, so they cannot be
 * renamed.
 */
export const SYSTEM_PAYEE_NAMES = {
	startingBalance: "Starting Balance",
	reconciliationAdjustment: "Reconciliation Balance Adjustment",
	balanceSyncAdjustment: "Balance Sync Adjustment",
	loanInterest: "Loan Interest and Fees",
} as const;

const SYSTEM_PAYEE_FOLDED_NAMES: ReadonlySet<string> = new Set(
	Object.values(SYSTEM_PAYEE_NAMES).map(foldPayeeName),
);

export function isSystemPayeeName(name: string): boolean {
	return SYSTEM_PAYEE_FOLDED_NAMES.has(foldPayeeName(name));
}

export const PAYEE_AUTO_CATEGORY_MODES = [
	"auto_learn",
	"always",
	"off",
] as const;
export type PayeeAutoCategoryMode = (typeof PAYEE_AUTO_CATEGORY_MODES)[number];
export const PAYEE_AUTO_CATEGORY_MODE_LABELS: Record<
	PayeeAutoCategoryMode,
	string
> = {
	auto_learn: "Auto-learn (2 of 3)",
	always: "Always use",
	off: "Off",
};

/**
 * The category to prefill for a Payee on a new transaction, scheduled
 * transaction, or imported row: none when its Auto-Categorization is Off.
 */
/** Bulk actions on the Payees checked in Settings > Payees. */
export const BULK_PAYEE_ACTIONS = ["hide", "delete"] as const;
export type BulkPayeeAction = (typeof BULK_PAYEE_ACTIONS)[number];
/** Most Payees one bulk Hide or Delete accepts. */
export const MAX_BULK_PAYEE_IDS = 400;

export function autofillCategoryId(payee: {
	autoCategoryId: string | null;
	autoCategoryMode: PayeeAutoCategoryMode;
}): string | null {
	return payee.autoCategoryMode === "off" ? null : payee.autoCategoryId;
}

export const REVIEW_STATUSES = ["needs_review", "reviewed"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
	needs_review: "Needs Review",
	reviewed: "Reviewed",
};
/** The only file types an Attachment may hold, detected from its bytes. */
export const ATTACHMENT_MIME_TYPES = [
	"image/jpeg",
	"image/png",
	"image/webp",
	"image/heic",
	"application/pdf",
] as const;
export type AttachmentMimeType = (typeof ATTACHMENT_MIME_TYPES)[number];
/**
 * The Attachment types every mainstream browser can draw in an `<img>`; the
 * rest (HEIC, PDF) open in a new tab instead. A subset of
 * `ATTACHMENT_MIME_TYPES`, enforced by its type.
 */
export const PREVIEWABLE_ATTACHMENT_MIME_TYPES = [
	"image/jpeg",
	"image/png",
	"image/webp",
] as const satisfies readonly AttachmentMimeType[];
export type PreviewableAttachmentMimeType =
	(typeof PREVIEWABLE_ATTACHMENT_MIME_TYPES)[number];
export function isPreviewableAttachmentType(
	mimeType: string,
): mimeType is PreviewableAttachmentMimeType {
	return (PREVIEWABLE_ATTACHMENT_MIME_TYPES as readonly string[]).includes(
		mimeType,
	);
}
export const ATTACHMENT_MIME_TYPE_LABELS: Record<AttachmentMimeType, string> = {
	"image/jpeg": "JPEG",
	"image/png": "PNG",
	"image/webp": "WebP",
	"image/heic": "HEIC",
	"application/pdf": "PDF",
};
export const TAG_COLORS = [
	"red",
	"orange",
	"yellow",
	"green",
	"teal",
	"blue",
	"purple",
	"pink",
	"slate",
] as const;
export type TagColor = (typeof TAG_COLORS)[number];
export const TAG_COLOR_LABELS: Record<TagColor, string> = {
	red: "Red",
	orange: "Orange",
	yellow: "Yellow",
	green: "Green",
	teal: "Teal",
	blue: "Blue",
	purple: "Purple",
	pink: "Pink",
	slate: "Slate",
};
export const TAG_FILTER_MODES = ["any", "all", "exclude"] as const;
export type TagFilterMode = (typeof TAG_FILTER_MODES)[number];
export const TAG_FILTER_MODE_LABELS: Record<TagFilterMode, string> = {
	any: "Any",
	all: "All",
	exclude: "Exclude",
};
export const SCHEDULE_FREQUENCIES = [
	"once",
	"daily",
	"weekly",
	"biweekly",
	"twice_a_month",
	"every_4_weeks",
	"monthly",
	"every_other_month",
	"every_3_months",
	"every_4_months",
	"twice_a_year",
	"yearly",
	"every_other_year",
	"custom_days",
] as const;
export type ScheduleFrequency = (typeof SCHEDULE_FREQUENCIES)[number];
export const SCHEDULE_FREQUENCY_LABELS: Record<ScheduleFrequency, string> = {
	once: "Once",
	daily: "Daily",
	weekly: "Weekly",
	biweekly: "Every 2 Weeks",
	twice_a_month: "Twice a Month",
	every_4_weeks: "Every 4 Weeks",
	monthly: "Monthly",
	every_other_month: "Every Other Month",
	every_3_months: "Every 3 Months",
	every_4_months: "Every 4 Months",
	twice_a_year: "Twice a Year",
	yearly: "Yearly",
	every_other_year: "Every Other Year",
	custom_days: "Custom Days",
};
/** What a schedule's cadence reads as: "Monthly", or "Every 10d". */
export function scheduleFrequencyLabel({
	frequency,
	intervalDays,
}: {
	frequency: ScheduleFrequency;
	intervalDays: number | null;
}): string {
	return frequency === "custom_days" && intervalDays
		? `Every ${intervalDays}d`
		: SCHEDULE_FREQUENCY_LABELS[frequency];
}
export function scheduleAutoPostLabel(autoPost: boolean): string {
	return autoPost ? "Auto-post" : "Reminder only";
}
export function scheduleSplitLabel(splitCount: number): string {
	return `Split (${splitCount})`;
}
/**
 * The cadences local detection proposes for a Detected Recurring candidate:
 * weekly, biweekly, monthly, quarterly and yearly.
 */
export const DETECTED_RECURRING_FREQUENCIES = [
	"weekly",
	"biweekly",
	"monthly",
	"every_3_months",
	"yearly",
] as const satisfies readonly ScheduleFrequency[];
export type DetectedRecurringFrequency =
	(typeof DETECTED_RECURRING_FREQUENCIES)[number];
export const SCHEDULE_STATUSES = ["active", "paused", "ended"] as const;
export type ScheduleStatus = (typeof SCHEDULE_STATUSES)[number];
/**
 * What a recorded Scheduled Transaction occurrence holds: `posted` from the
 * schedule (by hand or auto-post), or a user override from the Recurring page:
 * `linked` to an existing ledger transaction, or `skipped`.
 */
export const SCHEDULED_OCCURRENCE_STATUSES = [
	"posted",
	"linked",
	"skipped",
] as const;
export type ScheduledOccurrenceStatus =
	(typeof SCHEDULED_OCCURRENCE_STATUSES)[number];
/** A user override on the Recurring page, which Undo skip / Unlink removes. */
export type RecurringOccurrenceOverride = Exclude<
	ScheduledOccurrenceStatus,
	"posted"
>;
/** The action that removes each override on the Recurring page. */
export const RECURRING_OVERRIDE_UNDO_LABELS: Record<
	RecurringOccurrenceOverride,
	string
> = {
	skipped: "Undo skip",
	linked: "Unlink",
};
export const SCHEDULE_STATUS_LABELS: Record<ScheduleStatus, string> = {
	active: "Active",
	paused: "Paused",
	ended: "Ended",
};
/**
 * How a Scheduled Transaction is named in lists: the transfer it makes, else
 * its Payee. `amount` is signed from the schedule's account's point of view.
 */
export function scheduledTransactionName({
	transferAccountName,
	payeeName,
	amount,
}: {
	transferAccountName: string | null;
	payeeName: string | null;
	amount: number;
}): string {
	if (transferAccountName) {
		return `Transfer ${amount > 0 ? "from" : "to"} ${transferAccountName}`;
	}
	return payeeName ?? "No Payee";
}
/**
 * The confirmation-gated status of one Scheduled Transaction occurrence on
 * the Recurring page (ADR-0006). Paid only once the resolved ledger row is
 * cleared or reviewed. `skipped` when the user skipped it.
 */
export const RECURRING_OCCURRENCE_STATUSES = [
	"paid_as_expected",
	"paid_amount_changed",
	"upcoming",
	"missed",
	"skipped",
] as const;
export type RecurringOccurrenceStatus =
	(typeof RECURRING_OCCURRENCE_STATUSES)[number];
/** What a Scheduled Transaction occurrence is, for the Recurring type pills. */
export type RecurringType = "expense" | "income" | "transfer";

export const RECURRING_TYPE_FILTERS = [
	{ id: "all", label: "All" },
	{ id: "expense", label: "Bills / Expenses" },
	{ id: "income", label: "Income" },
	{ id: "transfer", label: "Transfers" },
] as const;
export type RecurringTypeFilter = (typeof RECURRING_TYPE_FILTERS)[number]["id"];

export const RECURRING_OCCURRENCE_STATUS_LABELS: Record<
	RecurringOccurrenceStatus,
	string
> = {
	paid_as_expected: "Paid as expected",
	paid_amount_changed: "Paid (amount changed)",
	upcoming: "Upcoming / Due",
	missed: "Missed / Past due",
	skipped: "Skipped",
};
/** `upcoming` while its resolved ledger row is still unconfirmed. */
export const RECURRING_AWAITING_CONFIRMATION_LABEL =
	"Due / Awaiting confirmation";
/**
 * How an occurrence found its ledger row, in resolution order: a Link the
 * user recorded on the Recurring page, the row's own `scheduledTransactionId`,
 * a Transaction Match, then a same-sign Payee row within ±7 days of the due
 * date.
 */
export const RECURRING_RESOLUTION_SOURCES = [
	"link",
	"schedule",
	"transaction_match",
	"payee",
] as const;
export type RecurringResolutionSource =
	(typeof RECURRING_RESOLUTION_SOURCES)[number];
export const LEGACY_DATED_TARGET_TYPES = [
	"balance_by_date",
	"debt_payoff",
] as const;
export type LegacyDatedTargetType = (typeof LEGACY_DATED_TARGET_TYPES)[number];
export const TARGET_TYPES = [
	"monthly_funding",
	"refill_up_to",
	"balance",
	...LEGACY_DATED_TARGET_TYPES,
] as const;
export type TargetType = (typeof TARGET_TYPES)[number];
export const TARGET_CADENCES = [
	"weekly",
	"monthly",
	"yearly",
	"custom",
] as const;
export type TargetCadence = (typeof TARGET_CADENCES)[number];
export const TARGET_CADENCE_LABELS: Record<TargetCadence, string> = {
	weekly: "Weekly",
	monthly: "Monthly",
	yearly: "Yearly",
	custom: "Custom",
};
export const CATEGORY_TARGET_ROLLOVER_BEHAVIORS = [
	"set_aside",
	"refill_up_to",
	"have_balance",
] as const;
export const TARGET_ROLLOVER_BEHAVIORS = [
	...CATEGORY_TARGET_ROLLOVER_BEHAVIORS,
	"cc_payoff_by_date",
] as const;
export type TargetRolloverBehavior = (typeof TARGET_ROLLOVER_BEHAVIORS)[number];
/**
 * What a legacy `type` Target stores in the unified shape (migration 0015):
 * its cadence, rollover behavior and, for a dated type, the `legacyType` that
 * keeps it a Legacy Dated Target. `TargetService` and a legacy-backup restore
 * both read it.
 */
export const LEGACY_TARGET_TYPE_DEFINITIONS = {
	monthly_funding: {
		cadence: "monthly",
		rolloverBehavior: "set_aside",
		legacyType: null,
	},
	refill_up_to: {
		cadence: "monthly",
		rolloverBehavior: "refill_up_to",
		legacyType: null,
	},
	balance: {
		cadence: "monthly",
		rolloverBehavior: "have_balance",
		legacyType: null,
	},
	balance_by_date: {
		cadence: "custom",
		rolloverBehavior: "have_balance",
		legacyType: "balance_by_date",
	},
	debt_payoff: {
		cadence: "custom",
		rolloverBehavior: "set_aside",
		legacyType: "debt_payoff",
	},
} as const satisfies Record<
	TargetType,
	{
		cadence: TargetCadence;
		rolloverBehavior: TargetRolloverBehavior;
		legacyType: LegacyDatedTargetType | null;
	}
>;
export function isTargetType(value: unknown): value is TargetType {
	return (TARGET_TYPES as readonly unknown[]).includes(value);
}
export const TARGET_ROLLOVER_BEHAVIOR_LABELS: Record<
	TargetRolloverBehavior,
	string
> = {
	set_aside: "Set Aside Another",
	refill_up_to: "Refill Up to",
	have_balance: "Have a Balance of",
	cc_payoff_by_date: "Pay Off Balance by Date",
};
export const TARGET_INTERVAL_UNITS = ["months", "years"] as const;
export type TargetIntervalUnit = (typeof TARGET_INTERVAL_UNITS)[number];
export const TARGET_INTERVAL_UNIT_LABELS: Record<TargetIntervalUnit, string> = {
	months: "Months",
	years: "Years",
};

export function isValidMonth(value: unknown): value is Month {
	return (
		typeof value === "string" &&
		value.length === 7 &&
		/^\d{4}-(0[1-9]|1[0-2])$/.test(value) &&
		!value.startsWith("0000")
	);
}

// Calendar numbering follows Date.getUTCDay(): Sunday is 0.
export const DAY_OF_WEEK_LABELS = [
	"Sunday",
	"Monday",
	"Tuesday",
	"Wednesday",
	"Thursday",
	"Friday",
	"Saturday",
] as const;

export function isValidDayOfWeek(value: number): boolean {
	return (
		Number.isInteger(value) && value >= 0 && value < DAY_OF_WEEK_LABELS.length
	);
}

export function isValidDayOfMonth(value: number): boolean {
	return Number.isInteger(value) && value >= 1 && value <= 31;
}

export function isValidDay(value: unknown): value is Day {
	if (
		typeof value !== "string" ||
		value.length !== 10 ||
		!/^\d{4}-\d{2}-\d{2}$/.test(value)
	) {
		return false;
	}
	const month = monthFromDay(value);
	return (
		isValidMonth(month) &&
		value.slice(8) !== "00" &&
		value <= lastDayOfMonth(month)
	);
}

const MS_PER_DAY = 86_400_000;

function dayToUtcMs(day: Day): number {
	return Date.parse(`${day}T00:00:00Z`);
}

/** The day `days` after `day` (negative goes back), in UTC calendar days. */
export function addDays(day: Day, days: number): Day {
	return new Date(dayToUtcMs(day) + days * MS_PER_DAY)
		.toISOString()
		.slice(0, 10);
}

/** Absolute number of calendar days between two days. */
export function dayDistance(a: Day, b: Day): number {
	return Math.abs(Math.round((dayToUtcMs(a) - dayToUtcMs(b)) / MS_PER_DAY));
}

/**
 * Splits the inclusive range `start`..`end` into contiguous inclusive windows
 * of at most `maxDays` days, with no gaps or overlaps. Empty when start > end.
 */
export function chunkDayRange(
	start: Day,
	end: Day,
	maxDays: number,
): { start: Day; end: Day }[] {
	if (!Number.isInteger(maxDays) || maxDays < 1) {
		throw new RangeError("maxDays must be a positive integer");
	}
	const windows: { start: Day; end: Day }[] = [];
	let cursor = start;
	while (cursor <= end) {
		const windowEnd = addDays(cursor, maxDays - 1);
		const clipped = windowEnd < end ? windowEnd : end;
		windows.push({ start: cursor, end: clipped });
		cursor = addDays(clipped, 1);
	}
	return windows;
}

export function isValidMinor(value: unknown): value is Minor {
	return typeof value === "number" && Number.isSafeInteger(value);
}

/**
 * Whether `value` can be a Budget's **Reference Monthly Income**: unset
 * (`null`) or a nonnegative Minor amount. The one rule behind both
 * `BudgetService.update`'s 400 and Migration Import's blocking preview error;
 * both report {@link REFERENCE_MONTHLY_INCOME_INVALID_MESSAGE}.
 */
export function isValidReferenceMonthlyIncome(
	value: unknown,
): value is Minor | null {
	return value === null || (isValidMinor(value) && value >= 0);
}

export const REFERENCE_MONTHLY_INCOME_INVALID_MESSAGE =
	"Reference Monthly Income must be a nonnegative integer amount";

const FALLBACK_TIMEZONES = [
	"UTC",
	"America/New_York",
	"America/Chicago",
	"America/Denver",
	"America/Los_Angeles",
	"America/Toronto",
	"Europe/London",
	"Europe/Paris",
	"Europe/Berlin",
	"Asia/Tokyo",
	"Asia/Singapore",
	"Australia/Sydney",
	"Pacific/Auckland",
] as const;

const SUPPORTED_TIMEZONES: ReadonlySet<string> | null =
	typeof Intl.supportedValuesOf === "function"
		? new Set(["UTC", ...Intl.supportedValuesOf("timeZone")])
		: null;

export function getSupportedTimezones(): string[] {
	if (SUPPORTED_TIMEZONES) {
		return Array.from(SUPPORTED_TIMEZONES);
	}
	return [...FALLBACK_TIMEZONES];
}

export function isValidBudgetMode(value: unknown): value is BudgetMode {
	return (
		typeof value === "string" &&
		(BUDGET_MODES as readonly string[]).includes(value)
	);
}

export function isValidCategoryGroupKind(
	value: unknown,
): value is CategoryGroupKind {
	return (
		typeof value === "string" &&
		(CATEGORY_GROUP_KINDS as readonly string[]).includes(value)
	);
}

/**
 * Why a Category Group of `kind` can't exist in a Budget in `mode`, or null
 * when it can. The one rule behind both the Category service's 422 and
 * Migration Import's blocking preview error.
 */
export function categoryGroupKindRefusal(
	mode: BudgetMode,
	kind: CategoryGroupKind,
): string | null {
	if (mode === "zero_based" && kind === "income") {
		return "Income category groups are not allowed in Zero-Based Mode";
	}
	if (mode === "forecast" && kind === "cc_payment") {
		return "Credit Card Payment category groups are not allowed in Forecast Mode";
	}
	return null;
}

/**
 * Why a Category can't be linked to a credit card account in a `mode` Budget,
 * or null when it can. Only Zero-Based Budgets have Credit Card Payment
 * Categories. The one rule behind both the Category service's 422 and Migration
 * Import's blocking preview error.
 */
export function linkedAccountModeRefusal(mode: BudgetMode): string | null {
	return mode === "forecast"
		? "Linked Credit Card Payment categories are not allowed in Forecast Mode"
		: null;
}

export function isValidReviewStatus(value: unknown): value is ReviewStatus {
	return (
		typeof value === "string" &&
		(REVIEW_STATUSES as readonly string[]).includes(value)
	);
}

export function isValidTagColor(value: unknown): value is TagColor {
	return (
		typeof value === "string" &&
		(TAG_COLORS as readonly string[]).includes(value)
	);
}

export function isValidTagFilterMode(value: unknown): value is TagFilterMode {
	return (
		typeof value === "string" &&
		(TAG_FILTER_MODES as readonly string[]).includes(value)
	);
}

export function isValidScheduleFrequency(
	value: unknown,
): value is ScheduleFrequency {
	return (
		typeof value === "string" &&
		(SCHEDULE_FREQUENCIES as readonly string[]).includes(value)
	);
}

export function isValidScheduleStatus(value: unknown): value is ScheduleStatus {
	return (
		typeof value === "string" &&
		(SCHEDULE_STATUSES as readonly string[]).includes(value)
	);
}

const IANA_SEGMENT_RE = /^[A-Z][A-Za-z0-9_+-]*$/;
const IANA_UPPERCASE_LOCATION_RE = /^(?:[A-Z]{2,3}|GMT(?:0|[+-]\d{1,2})?)$/;

function hasValidIanaTimezoneShape(value: string): boolean {
	const segments = value.split("/");
	if (segments.length < 2 || segments.length > 3) return false;
	const [area, ...rest] = segments;
	if (!IANA_SEGMENT_RE.test(area)) return false;
	if (area !== "US" && !/[a-z]/.test(area)) return false;
	for (const segment of rest) {
		if (!IANA_SEGMENT_RE.test(segment)) return false;
		if (!/[a-z]/.test(segment) && !IANA_UPPERCASE_LOCATION_RE.test(segment)) {
			return false;
		}
	}
	if (area === "Etc" && rest.length === 1) {
		const location = rest[0];
		if (/^(?:utc|uct|gmt(?:0|[+-]\d{1,2})?)$/i.test(location)) {
			return IANA_UPPERCASE_LOCATION_RE.test(location);
		}
	}
	return true;
}

export function isValidTimezone(value: unknown): value is string {
	if (
		typeof value !== "string" ||
		value.length === 0 ||
		value.trim() !== value
	) {
		return false;
	}
	if (value === "UTC") return true;
	if (!hasValidIanaTimezoneShape(value)) return false;
	if (SUPPORTED_TIMEZONES?.has(value)) return true;
	try {
		const resolved = new Intl.DateTimeFormat("en-US", {
			timeZone: value,
		}).resolvedOptions().timeZone;
		if (typeof resolved !== "string" || resolved.length === 0) return false;
		if (resolved.toLowerCase() === value.toLowerCase()) {
			return resolved === value;
		}
		return true;
	} catch {
		return false;
	}
}

export function detectBrowserTimezone(): string {
	try {
		const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
		return isValidTimezone(detected) ? detected : "UTC";
	} catch {
		return "UTC";
	}
}

export function addMonths(month: Month, delta: number): Month {
	if (!isValidMonth(month) || !Number.isSafeInteger(delta)) {
		throw new RangeError("Expected a valid month and an integer month offset");
	}
	const index =
		Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 + delta;
	if (index < 12 || index >= 10000 * 12) {
		throw new RangeError("Resulting month is outside years 0001–9999");
	}
	const year = String(Math.floor(index / 12)).padStart(4, "0");
	const monthOfYear = String((index % 12) + 1).padStart(2, "0");
	return `${year}-${monthOfYear}`;
}

export function compareMonths(a: Month, b: Month): -1 | 0 | 1 {
	return a < b ? -1 : a > b ? 1 : 0;
}

export function monthFromDay(day: Day): Month {
	return day.slice(0, 7);
}

export function lastDayOfMonth(month: Month): Day {
	if (!isValidMonth(month)) throw new RangeError("Expected a valid month");
	const year = Number(month.slice(0, 4));
	const monthOfYear = month.slice(5);
	if (monthOfYear === "02") {
		const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
		return `${month}-${leap ? 29 : 28}`;
	}
	const days = ["04", "06", "09", "11"].includes(monthOfYear) ? 30 : 31;
	return `${month}-${days}`;
}

export function clampDayToMonth(month: Month, dayOfMonth: number): Day {
	const lastDay = lastDayOfMonth(month);
	const maxDay = Number(lastDay.slice(8));
	const clamped = Math.min(Math.max(1, dayOfMonth), maxDay);
	return `${month}-${String(clamped).padStart(2, "0")}`;
}

export function monthRange(startMonth: Month, endMonth: Month): Month[] {
	if (!isValidMonth(startMonth) || !isValidMonth(endMonth)) {
		throw new RangeError("Expected valid start and end months");
	}
	const months: Month[] = [];
	for (let month = startMonth; month <= endMonth; month = addMonths(month, 1)) {
		months.push(month);
		if (month === endMonth) break;
	}
	return months;
}

/** Longest month range a report accepts, counting both end months. */
export const MAX_REPORT_MONTHS = 60;

/** Number of months from `startMonth` to `endMonth`, counting both. */
export function monthSpan(startMonth: Month, endMonth: Month): number {
	if (!isValidMonth(startMonth) || !isValidMonth(endMonth)) {
		throw new RangeError("Expected valid start and end months");
	}
	return (
		(Number(endMonth.slice(0, 4)) - Number(startMonth.slice(0, 4))) * 12 +
		Number(endMonth.slice(5)) -
		Number(startMonth.slice(5)) +
		1
	);
}

/** Whether a valid month range is longer than reports accept. */
export function exceedsReportRangeCap(
	startMonth: Month,
	endMonth: Month,
): boolean {
	return monthSpan(startMonth, endMonth) > MAX_REPORT_MONTHS;
}

// --- Transaction Rules ---

export const RULE_TEXT_OPERATORS = [
	"contains",
	"equals",
	"starts_with",
	"not_contains",
	"not_equals",
] as const;
export type RuleTextOperator = (typeof RULE_TEXT_OPERATORS)[number];
export const RULE_MEMBERSHIP_OPERATORS = ["is", "is_not"] as const;
export type RuleMembershipOperator = (typeof RULE_MEMBERSHIP_OPERATORS)[number];
export const RULE_CONTAINS_OPERATORS = ["contains", "not_contains"] as const;
export type RuleContainsOperator = (typeof RULE_CONTAINS_OPERATORS)[number];
export const RULE_AMOUNT_DIRECTIONS = ["outflow", "inflow", "any"] as const;
export type RuleAmountDirection = (typeof RULE_AMOUNT_DIRECTIONS)[number];
/** How an amount condition reads in a rule summary. */
export const RULE_AMOUNT_DIRECTION_LABELS: Record<RuleAmountDirection, string> =
	{ outflow: "Outflow", inflow: "Inflow", any: "Amount" };
export const RULE_AMOUNT_COMPARISONS = ["=", ">", ">=", "<", "<="] as const;
export type RuleAmountComparison = (typeof RULE_AMOUNT_COMPARISONS)[number];
/** Amount `between` compares the magnitude against an inclusive range. */
export const RULE_AMOUNT_RANGE_OPERATORS = ["between"] as const;
export type RuleAmountRangeOperator =
	(typeof RULE_AMOUNT_RANGE_OPERATORS)[number];
/** Category criteria that test for no Category rather than list one. */
export const RULE_CATEGORY_STATE_OPERATORS = ["is_uncategorized"] as const;
export type RuleCategoryStateOperator =
	(typeof RULE_CATEGORY_STATE_OPERATORS)[number];
/** Memo criteria that test for no Memo rather than compare text. */
export const RULE_MEMO_STATE_OPERATORS = ["is_empty"] as const;
export type RuleMemoStateOperator = (typeof RULE_MEMO_STATE_OPERATORS)[number];
export const RULE_TAG_OPERATORS = ["has_any", "has_all", "has_none"] as const;
export type RuleTagOperator = (typeof RULE_TAG_OPERATORS)[number];

/** IF criteria the rule editor offers, in menu order. */
export const RULE_CONDITION_FIELDS = [
	"originalStatement",
	"payee",
	"amount",
	"account",
	"category",
	"memo",
	"tags",
] as const;
/**
 * A criterion can also test Member Attribution; the editor offers it only on a
 * Budget that shows attribution chrome, so it is not in the menu list above.
 */
export type RuleConditionField =
	(typeof RULE_CONDITION_FIELDS)[number] | "memberAttribution";
export const RULE_CONDITION_FIELD_LABELS: Record<RuleConditionField, string> = {
	originalStatement: "Original Statement",
	payee: "Payee",
	amount: "Amount",
	account: "Account",
	category: "Category",
	memo: "Memo",
	tags: "Tags",
	memberAttribution: "Member Attribution",
};

export const RULE_MEMO_MODES = ["replace", "append", "set_if_empty"] as const;
export type RuleMemoMode = (typeof RULE_MEMO_MODES)[number];
export const RULE_MEMO_MODE_LABELS: Record<RuleMemoMode, string> = {
	replace: "Replace",
	append: "Append",
	set_if_empty: "Set only if empty",
};

export const AUTO_SPLIT_MODES = [
	"percent",
	"fixed",
	"fixed_plus_percent_remainder",
] as const;
export type AutoSplitMode = (typeof AUTO_SPLIT_MODES)[number];

/** One step's outcome in a Transaction Rule cascade trace. */
export const RULE_TRACE_STATUSES = [
	"matched",
	"stopped_chain",
	"already_split_guarded",
	"transfer_category_skipped",
	"goal_link_skipped",
	"halted",
	"condition_not_met",
	"disabled",
	"protected_system",
] as const;
export type RuleTraceStatus = (typeof RULE_TRACE_STATUSES)[number];
export const RULE_TRACE_STATUS_LABELS: Record<RuleTraceStatus, string> = {
	matched: "Matched",
	stopped_chain: "STOPPED CHAIN",
	already_split_guarded: "Already-split guarded",
	transfer_category_skipped: "Transfer has no Category",
	goal_link_skipped: "Goal link skipped",
	/** Transaction X-Ray appends the halting rule, e.g. `Halted by #2 Amazon`. */
	halted: "Halted by",
	condition_not_met: "Condition not met",
	disabled: "Disabled",
	protected_system: "Protected system entry",
};

/**
 * Why a matched rule left part of the row alone, most prominent first:
 * - `already_split`: the row was split before the cascade, so it holds its
 *   Category and Goal links on its lines;
 * - `transfer_category`: it is a transfer leg that carries no Category
 *   (Budget↔Budget, Tracking↔Tracking, or the Tracking side of a
 *   cross-boundary transfer);
 * - `goal_link`: the rule's Goal is archived or deleted, or can't take a link
 *   of this kind from this row (**Spend from Goal** on an inflow).
 */
export const RULE_GUARDS = [
	"already_split",
	"transfer_category",
	"goal_link",
] as const;
export type RuleGuard = (typeof RULE_GUARDS)[number];
/** The trace status a guard gives a matched step that has no stop gate. */
export const RULE_GUARD_STATUSES = {
	already_split: "already_split_guarded",
	transfer_category: "transfer_category_skipped",
	goal_link: "goal_link_skipped",
} as const satisfies Record<RuleGuard, RuleTraceStatus>;

/** Why the terminal Payee Auto-Category fallback left a row alone. */
export const RULE_FALLBACK_SKIP_REASONS = [
	"protected_system",
	"rule_classified",
	"already_classified",
	"no_payee",
	"no_auto_category",
] as const;
export type RuleFallbackSkipReason =
	(typeof RULE_FALLBACK_SKIP_REASONS)[number];
export const RULE_FALLBACK_SKIP_REASON_LABELS: Record<
	RuleFallbackSkipReason,
	string
> = {
	protected_system: "Protected system entry",
	rule_classified: "A rule already set the Category, Split, or Transfer",
	already_classified: "The row already has a Category, Split, or Transfer",
	no_payee: "The row has no saved Payee",
	no_auto_category: "The Payee has no Auto-Category",
};

export const RULE_OPERATOR_LABELS: Record<
	| RuleTextOperator
	| RuleMembershipOperator
	| RuleTagOperator
	| RuleCategoryStateOperator
	| RuleMemoStateOperator,
	string
> = {
	contains: "contains",
	equals: "is exactly",
	starts_with: "starts with",
	not_contains: "doesn't contain",
	not_equals: "is not exactly",
	is: "is",
	is_not: "is not",
	has_any: "has any of",
	has_all: "has all of",
	has_none: "has none of",
	is_uncategorized: "is uncategorized",
	is_empty: "is empty",
};

export const AUTO_SPLIT_MODE_LABELS: Record<AutoSplitMode, string> = {
	percent: "Percent",
	fixed: "Fixed amounts",
	fixed_plus_percent_remainder: "Fixed + percent of remainder",
};

/** Settings > Rules quick filters. */
export const TRANSACTION_RULE_FILTERS = [
	"all",
	"auto_splits",
	"transfers",
	"stop_gates",
	"needs_attention",
] as const;
export type TransactionRuleFilter = (typeof TRANSACTION_RULE_FILTERS)[number];
export const TRANSACTION_RULE_FILTER_LABELS: Record<
	TransactionRuleFilter,
	string
> = {
	all: "All",
	auto_splits: "Auto-Splits",
	transfers: "Transfers",
	stop_gates: "Stop Gates",
	needs_attention: "Needs Attention",
};

/** The kinds of Budget row a Transaction Rule can reference by ID. */
export const RULE_ROW_REFERENCE_KINDS = [
	"payee",
	"category",
	"account",
	"tag",
	"goal",
] as const;
export type RuleRowReferenceKind = (typeof RULE_ROW_REFERENCE_KINDS)[number];
export const RULE_ROW_REFERENCE_LABELS: Record<RuleRowReferenceKind, string> = {
	account: "Account",
	category: "Category",
	goal: "Goal",
	payee: "Payee",
	tag: "Tag",
};
/** Placeholder for an empty list criterion in summaries and read-only pickers. */
export const RULE_UNSET_REFERENCE_LABEL = "(unset)";
/** Placeholder for a blank Auto-Split line Category in rule summaries. */
export const RULE_UNSET_CATEGORY_LABEL = "(unset Category)";

// --- Bank Sync ---

export const BANK_SYNC_PROVIDERS = ["simplefin", "teller", "plaid"] as const;
export type BankSyncProviderId = (typeof BANK_SYNC_PROVIDERS)[number];
export const BANK_SYNC_PROVIDER_LABELS: Record<BankSyncProviderId, string> = {
	simplefin: "SimpleFIN",
	teller: "Teller",
	plaid: "Plaid",
};
/**
 * Where a cached price came from: a Market Data Provider, or the bank that
 * holds a synced **Holding** (its institution price).
 */
export const MARKET_PRICE_SOURCES = [
	...MARKET_DATA_PROVIDERS,
	...BANK_SYNC_PROVIDERS,
] as const;
export const BANK_SYNC_CONNECT_LABELS: Record<BankSyncProviderId, string> = {
	simplefin: "Connect SimpleFIN",
	teller: "Connect Teller",
	plaid: "Connect Plaid",
};
export const BANK_SYNC_REPLACE_CREDENTIALS_LABELS: Partial<
	Record<BankSyncProviderId, string>
> = {
	teller: "Replace mTLS certificate",
	plaid: "Update API keys",
};

export const TELLER_ENVIRONMENTS = [
	"sandbox",
	"development",
	"production",
] as const;
export type TellerEnvironment = (typeof TELLER_ENVIRONMENTS)[number];
export const TELLER_ENVIRONMENT_LABELS: Record<TellerEnvironment, string> = {
	sandbox: "Sandbox",
	development: "Development",
	production: "Production",
};

export const TELLER_DISCONNECT_QUOTA_WARNING =
	"Deleting a Teller development enrollment does not restore your 100 lifetime quota";

export const PLAID_ENVIRONMENTS = ["sandbox", "production"] as const;
export type PlaidEnvironment = (typeof PLAID_ENVIRONMENTS)[number];
export const PLAID_ENVIRONMENT_LABELS: Record<PlaidEnvironment, string> = {
	sandbox: "Sandbox",
	production: "Production",
};

export const BANK_CONNECTION_STATUSES = [
	"active",
	"reconnect_required",
	"error",
	"paused",
] as const;
export type BankConnectionStatus = (typeof BANK_CONNECTION_STATUSES)[number];
export const BANK_CONNECTION_STATUS_LABELS: Record<
	BankConnectionStatus,
	string
> = {
	active: "Connected",
	reconnect_required: "Reconnect required",
	error: "Error",
	paused: "Paused",
};

export const SYNC_MODES = ["transactions_and_balance", "balance_only"] as const;
export type SyncMode = (typeof SYNC_MODES)[number];
export const SYNC_MODE_LABELS: Record<SyncMode, string> = {
	transactions_and_balance: "Transactions + Balance",
	balance_only: "Balance Only",
};
export const SYNC_MODE_DESCRIPTIONS: Record<SyncMode, string> = {
	transactions_and_balance:
		"Imports transactions and keeps the bank's balance.",
	balance_only:
		"Follows the bank's balance with one Balance Sync Adjustment a day. No transactions are imported.",
};
/** Added to Balance Only's description for Investment Accounts. */
export const HOLDINGS_SYNC_DESCRIPTION =
	"With Plaid, an account valued from its Holdings syncs those instead.";
/** Shown instead when the account type allows only one Sync Mode. */
export const FIXED_SYNC_MODE_DESCRIPTION =
	"Budget Accounts always import transactions.";

/**
 * How Bank Sync paired a ledger row: `matched` is a Transaction Match (the
 * user's entry adopted a posted import), `transfer_auto_paired` two synced
 * rows paired as a transfer.
 */
export const TRANSACTION_MATCH_STATES = [
	"none",
	"matched",
	"transfer_auto_paired",
] as const;
export type TransactionMatchState = (typeof TRANSACTION_MATCH_STATES)[number];

/** What a **Personal Access Token** may do, before its owner's live **Budget Role** caps it. */
export const PERSONAL_ACCESS_TOKEN_CAPABILITIES = [
	"read",
	"read_write",
] as const;
export type PersonalAccessTokenCapability =
	(typeof PERSONAL_ACCESS_TOKEN_CAPABILITIES)[number];
export const PERSONAL_ACCESS_TOKEN_CAPABILITY_LABELS: Record<
	PersonalAccessTokenCapability,
	string
> = {
	read: "Read only",
	read_write: "Read & Write",
};

/** Which **Budgets** a **Personal Access Token** reaches. */
export const PERSONAL_ACCESS_TOKEN_SCOPE_MODES = [
	"all_budgets",
	"selected_budgets",
] as const;
export type PersonalAccessTokenScopeMode =
	(typeof PERSONAL_ACCESS_TOKEN_SCOPE_MODES)[number];
export const PERSONAL_ACCESS_TOKEN_SCOPE_MODE_LABELS: Record<
	PersonalAccessTokenScopeMode,
	string
> = {
	all_budgets: "All my budgets",
	selected_budgets: "Specific budgets",
};

/** Lifetimes offered when creating a **Personal Access Token**. */
export const PERSONAL_ACCESS_TOKEN_EXPIRIES = [
	"30d",
	"90d",
	"1y",
	"never",
] as const;
export type PersonalAccessTokenExpiry =
	(typeof PERSONAL_ACCESS_TOKEN_EXPIRIES)[number];
/** Each lifetime in days (`null`: never expires). */
export const PERSONAL_ACCESS_TOKEN_EXPIRY_DAYS: Record<
	PersonalAccessTokenExpiry,
	number | null
> = {
	"30d": 30,
	"90d": 90,
	"1y": 365,
	never: null,
};
export const PERSONAL_ACCESS_TOKEN_EXPIRY_LABELS: Record<
	PersonalAccessTokenExpiry,
	string
> = {
	"30d": "30 days",
	"90d": "90 days",
	"1y": "1 year",
	never: "Never",
};

/**
 * Entities a **Budget Revision** tracks (ADR-0008). Each is named after its
 * table; a `sync_tombstone` row records which one was deleted.
 */
export const SYNC_ENTITY_TYPES = [
	"financial_account",
	"category_group",
	"category",
	"monthly_budget",
	"forecast_plan_entry",
	"target",
	"payee",
	"tag",
	"transaction",
	"scheduled_transaction",
	"goal",
] as const;
export type SyncEntityType = (typeof SYNC_ENTITY_TYPES)[number];

// --- Forecast Mode Goals (ADR-0005) ---

/** Account-backed **Goal** kinds in **Forecast Mode**. */
export const GOAL_KINDS = ["save_up", "pay_down"] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];
export const GOAL_KIND_LABELS: Record<GoalKind, string> = {
	save_up: "Save Up",
	pay_down: "Pay Down",
};

/** How a **Fund Allocation** claims an account's balance for a **Save Up** **Goal**. */
export const GOAL_ALLOCATION_MODES = ["fixed_amount", "full_balance"] as const;
export type GoalAllocationMode = (typeof GOAL_ALLOCATION_MODES)[number];
export const GOAL_ALLOCATION_MODE_LABELS: Record<GoalAllocationMode, string> = {
	fixed_amount: "Fixed amount",
	full_balance: "Full balance",
};

/** How a ledger transaction or split links to a **Save Up** **Goal**. */
export const GOAL_LINK_KINDS = ["contribution", "spend_from_goal"] as const;
export type GoalLinkKind = (typeof GOAL_LINK_KINDS)[number];
export const GOAL_LINK_KIND_LABELS: Record<GoalLinkKind, string> = {
	contribution: "Contribution",
	spend_from_goal: "Spend from Goal",
};
/** Shown for a transaction or split line that isn't linked to a **Goal**. */
export const NO_GOAL_LABEL = "No Goal";

/** How a liability payment is tracked in **Forecast Mode** (Double-Count Guard). */
export const GOAL_LIABILITY_TRACKING_PATHS = [
	"pay_down_goal",
	"expense_category",
	"unplanned",
] as const;
export type GoalLiabilityTrackingPath =
	(typeof GOAL_LIABILITY_TRACKING_PATHS)[number];
export const GOAL_LIABILITY_TRACKING_PATH_LABELS: Record<
	GoalLiabilityTrackingPath,
	string
> = {
	pay_down_goal: "Pay Down Goal",
	expense_category: "Expense Category",
	unplanned: "Unplanned",
};

/** How the **Loan Planner** splits a monthly payment across several debts. */
export const PAYOFF_STRATEGIES = ["minimums", "avalanche", "snowball"] as const;
export type PayoffStrategy = (typeof PAYOFF_STRATEGIES)[number];
export const PAYOFF_STRATEGY_LABELS: Record<PayoffStrategy, string> = {
	minimums: "Minimums Only",
	avalanche: "Avalanche",
	snowball: "Snowball",
};

/** The ways to test a payoff idea on one loan in the **Loan Planner**. */
export const LOAN_WHAT_IF_TABS = [
	"extra_monthly",
	"lump_sum",
	"target_date",
] as const;
export type LoanWhatIfTab = (typeof LOAN_WHAT_IF_TABS)[number];
export const LOAN_WHAT_IF_TAB_LABELS: Record<LoanWhatIfTab, string> = {
	extra_monthly: "Extra Monthly",
	lump_sum: "One-Time Lump Sum",
	target_date: "Target Payoff Date",
};

/** Progress classification for a **Goal** projection. */
export const GOAL_STATUSES = ["ahead", "on_track", "at_risk"] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];
export const GOAL_STATUS_LABELS: Record<GoalStatus, string> = {
	ahead: "Ahead",
	on_track: "On track",
	at_risk: "At risk",
};

/**
 * Why account-backed **Goals** can't be used in a `mode` **Budget**, or null
 * when they can (ADR-0005). Used by `GoalService` (422).
 */
export function goalModeRefusal(mode: BudgetMode): string | null {
	return mode === "forecast"
		? null
		: "Goals are only available in Forecast Mode";
}

/** Built-in single-account Register Import CSV presets auto-detected from headers. */
export const BUILT_IN_CSV_PRESETS = [
	"Monarch Money",
	"YNAB Register CSV",
] as const;
export type BuiltInCsvPreset = (typeof BUILT_IN_CSV_PRESETS)[number];

/** Per-user per-**Budget** landing tab options when opening `/budgets/$budgetId`. */
export const DASHBOARD_LANDING_TABS = [
	"auto",
	"dashboard",
	"budget",
	"recurring",
	"reports",
	"accounts",
] as const;
export type DashboardLandingTab = (typeof DASHBOARD_LANDING_TABS)[number];
export type ResolvedDashboardLandingTab = Exclude<DashboardLandingTab, "auto">;
export const DASHBOARD_LANDING_TAB_LABELS: Record<
	ResolvedDashboardLandingTab,
	string
> = {
	dashboard: "Dashboard",
	budget: "Budget",
	recurring: "Recurring",
	reports: "Reports",
	accounts: "All Accounts",
};

/** Canonical widget identifiers for the customizable **Dashboard**. */
export const DASHBOARD_WIDGET_IDS = [
	"budget_snapshot",
	"goals_progress",
	"net_worth",
	"cash_flow",
	"upcoming_recurring",
	"recent_transactions",
	"accounts_summary",
	"investments_summary",
] as const;
export type DashboardWidgetId = (typeof DASHBOARD_WIDGET_IDS)[number];
export const DASHBOARD_WIDGET_LABELS: Record<DashboardWidgetId, string> = {
	budget_snapshot: "Budget Snapshot",
	goals_progress: "Goals Progress",
	net_worth: "Net Worth Trend",
	cash_flow: "Cash Flow / Spending Trend",
	upcoming_recurring: "Upcoming Recurring",
	recent_transactions: "Recent Transactions",
	accounts_summary: "Accounts Summary",
	investments_summary: "Investments Summary",
};

/** Canonical account families, for the **Dashboard** Accounts Summary band and report filters. */
export const DASHBOARD_ACCOUNT_FAMILIES = [
	"cash",
	"credit_cards",
	"loans",
	"investments",
	"tracking",
] as const;
export type DashboardAccountFamily =
	(typeof DASHBOARD_ACCOUNT_FAMILIES)[number];
export const DASHBOARD_ACCOUNT_FAMILY_LABELS: Record<
	DashboardAccountFamily,
	string
> = {
	cash: "Cash",
	credit_cards: "Credit Cards",
	loans: "Loans",
	investments: "Investments",
	tracking: "Tracking",
};

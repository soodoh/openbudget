/**
 * THROWAWAY PROTOTYPE DATA & STATE ENGINE — do not merge to main.
 * In-memory dataset and pure Cash Flow Sankey + Customizable Dashboard state
 * for validating ticket #37 (Cash Flow Sankey report & Customizable Dashboard).
 */
import { useMemo, useState } from "react";

export type BudgetMode = "forecast" | "zero-based";
export type BudgetRole = "owner" | "editor" | "viewer";
export type PrototypeSurface = "reports" | "dashboard";
export type ViewportPreview = "responsive" | "mobile";
export type SankeyGrouping =
	| "category-group"
	| "category"
	| "group-to-category"
	| "flex-bucket";

export type DatePreset =
	| "this-month"
	| "last-month"
	| "last-3-months"
	| "ytd"
	| "custom";

export type FlexBucket = "Fixed" | "Flexible" | "Non-Monthly";
export type MemberTag = "Shared" | "Alex" | "Sam";

export interface ProtoTransaction {
	id: string;
	date: string; // YYYY-MM-DD
	payee: string;
	accountId: string;
	accountName: string;
	kind: "income" | "expense" | "transfer" | "cc-payment";
	/** Positive cents for inflows/refunds, negative cents for outflows */
	amountCents: number;
	/** Income category (used in Forecast Mode) or Expense category */
	categoryId: string;
	categoryName: string;
	categoryGroupId: string;
	categoryGroupName: string;
	flexBucket?: FlexBucket;
	member: MemberTag;
	tags: string[];
	goalName?: string;
	isSpendFromGoal?: boolean;
	isPending?: boolean;
	isHidden?: boolean;
	reviewStatus: "reviewed" | "needs-review";
	reviewer?: "Alex" | "Sam";
	memo?: string;
}

export interface IncludeExclude<T extends string = string> {
	include: T[];
	exclude: T[];
}

export interface CashFlowFilters {
	preset: DatePreset;
	startDate: string;
	endDate: string;
	accounts: IncludeExclude;
	categoryGroups: IncludeExclude;
	payees: IncludeExclude;
	tags: IncludeExclude;
	tagMatchMode: "ANY" | "ALL";
	members: IncludeExclude<MemberTag>;
	flexBuckets: IncludeExclude<FlexBucket>;
	goals: IncludeExclude;
	includeSpendFromGoal: boolean;
}

export interface SavedReport {
	id: string;
	name: string;
	description: string;
	grouping: SankeyGrouping;
	filters: CashFlowFilters;
	updatedBy: string;
}

export type DashboardWidgetId =
	| "budget-snapshot"
	| "net-worth"
	| "cash-flow"
	| "upcoming-recurring"
	| "recent-transactions"
	| "goals-progress"
	| "investments-summary";

export interface DashboardWidgetConfig {
	id: DashboardWidgetId;
	label: string;
	description: string;
	visible: boolean;
	modeScope: "both" | "forecast";
	requiresInvestments?: boolean;
}

export interface DrillDownSelection {
	id: string;
	title: string;
	subtitle: string;
	totalCents: number;
	kind:
		| "income"
		| "expense"
		| "savings"
		| "deficit"
		| "positive-inflow"
		| "flow";
	transactions: ProtoTransaction[];
}

export interface SankeyNodeData {
	id: string;
	label: string;
	sublabel?: string;
	column: number;
	valueCents: number;
	color: string;
	kind:
		| "income"
		| "deficit"
		| "pool"
		| "group"
		| "category"
		| "bucket"
		| "savings";
	percentOfFlow: number;
	transactions: ProtoTransaction[];
	groupId?: string;
}

export interface SankeyLinkData {
	id: string;
	sourceId: string;
	targetId: string;
	valueCents: number;
	color: string;
	label: string;
	transactions: ProtoTransaction[];
}

export interface PositiveInflowCategory {
	categoryId: string;
	categoryName: string;
	categoryGroupName: string;
	netCents: number;
	transactions: ProtoTransaction[];
}

export interface CashFlowComputation {
	totalIncomeCents: number;
	totalExpenseCents: number;
	netCashFlowCents: number;
	savingsRatePct: number;
	isDeficit: boolean;
	deficitCents: number;
	surplusCents: number;
	totalFlowCents: number;
	positiveInflowCategories: PositiveInflowCategory[];
	excludedCounts: {
		transfers: number;
		ccPayments: number;
		pending: number;
		hidden: number;
		spendFromGoal: number;
		spendFromGoalCents: number;
	};
	nodes: SankeyNodeData[];
	links: SankeyLinkData[];
	columnTitles: string[];
	filteredTransactions: ProtoTransaction[];
	comparison: {
		label: string;
		incomeDeltaPct: number;
		expenseDeltaPct: number;
		netDeltaCents: number;
		savingsRateDeltaPts: number;
	};
}

export interface RecurringItem {
	id: string;
	payee: string;
	category: string;
	dueDate: string;
	expectedCents: number;
	actualCents?: number;
	status: "paid" | "changed" | "due-awaiting" | "missed" | "upcoming";
	autoPost: boolean;
	kind: "bill" | "income";
}

export interface GoalSummary {
	id: string;
	name: string;
	kind: "save-up" | "pay-down";
	currentCents: number;
	targetCents: number;
	monthlyPlannedCents: number;
	status: "Ahead" | "On track" | "At risk";
	color: string;
}

export const ACCOUNTS_META = [
	{
		id: "acc-checking",
		name: "Joint Checking",
		family: "Budget",
		member: "Shared" as MemberTag,
		balanceCents: 1142000,
	},
	{
		id: "acc-sapphire",
		name: "Sapphire Reserve",
		family: "Budget",
		member: "Shared" as MemberTag,
		balanceCents: -234000,
	},
	{
		id: "acc-alex",
		name: "Alex Checking",
		family: "Budget",
		member: "Alex" as MemberTag,
		balanceCents: 318000,
	},
	{
		id: "acc-hys",
		name: "High-Yield Savings",
		family: "Budget",
		member: "Shared" as MemberTag,
		balanceCents: 614000,
	},
] as const;

export const ALL_CATEGORY_GROUPS = [
	{ id: "grp-housing", name: "Housing", color: "#3b82f6" },
	{ id: "grp-food", name: "Food & Dining", color: "#f97316" },
	{ id: "grp-transport", name: "Auto & Transit", color: "#8b5cf6" },
	{ id: "grp-living", name: "Everyday & Health", color: "#06b6d4" },
	{ id: "grp-lifestyle", name: "Lifestyle & Fun", color: "#ec4899" },
	{ id: "grp-travel", name: "Travel & Goals", color: "#eab308" },
] as const;

export const ALL_TAGS = [
	"essential",
	"vacation",
	"work-reimbursable",
	"tax-deductible",
	"home-repair",
] as const;

export const ALL_MEMBERS: readonly MemberTag[] = ["Shared", "Alex", "Sam"];
export const ALL_FLEX_BUCKETS: readonly FlexBucket[] = [
	"Fixed",
	"Flexible",
	"Non-Monthly",
];
export const ALL_GOALS = ["Europe Trip", "Emergency Fund"] as const;

const GROUP_COLORS: Record<string, string> = {
	"grp-housing": "#3b82f6",
	"grp-food": "#f97316",
	"grp-transport": "#8b5cf6",
	"grp-living": "#06b6d4",
	"grp-lifestyle": "#ec4899",
	"grp-travel": "#eab308",
};

const BUCKET_COLORS: Record<FlexBucket, string> = {
	Fixed: "#3b82f6",
	Flexible: "#f97316",
	"Non-Monthly": "#8b5cf6",
};

const INCOME_COLORS = ["#059669", "#10b981", "#14b8a6", "#34d399", "#0d9488"];

export const PROTO_TRANSACTIONS: ProtoTransaction[] = [
	// ===================== MARCH 2026 (THIS MONTH — SURPLUS SCENARIO) =====================
	{
		id: "tx-mar-inc-1",
		date: "2026-03-01",
		payee: "Acme Corp Payroll",
		accountId: "acc-checking",
		accountName: "Joint Checking",
		kind: "income",
		amountCents: 410000,
		categoryId: "inc-paycheck",
		categoryName: "Paycheck",
		categoryGroupId: "grp-income",
		categoryGroupName: "Income",
		member: "Alex",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-mar-inc-2",
		date: "2026-03-15",
		payee: "Acme Corp Payroll",
		accountId: "acc-checking",
		accountName: "Joint Checking",
		kind: "income",
		amountCents: 410000,
		categoryId: "inc-paycheck",
		categoryName: "Paycheck",
		categoryGroupId: "grp-income",
		categoryGroupName: "Income",
		member: "Alex",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-mar-inc-3",
		date: "2026-03-12",
		payee: "Northstar Design Co",
		accountId: "acc-alex",
		accountName: "Alex Checking",
		kind: "income",
		amountCents: 98000,
		categoryId: "inc-freelance",
		categoryName: "Freelance Consulting",
		categoryGroupId: "grp-income",
		categoryGroupName: "Income",
		member: "Sam",
		tags: ["tax-deductible"],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-mar-inc-4",
		date: "2026-03-20",
		payee: "Ally Bank Interest",
		accountId: "acc-hys",
		accountName: "High-Yield Savings",
		kind: "income",
		amountCents: 18500,
		categoryId: "inc-interest",
		categoryName: "Dividends & Interest",
		categoryGroupId: "grp-income",
		categoryGroupName: "Income",
		member: "Shared",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-mar-inc-5",
		date: "2026-03-22",
		payee: "Venmo — Dinner Split",
		accountId: "acc-checking",
		accountName: "Joint Checking",
		kind: "income",
		amountCents: 8500,
		categoryId: "inc-uncat",
		categoryName: "Uncategorized Income",
		categoryGroupId: "grp-income",
		categoryGroupName: "Income",
		member: "Shared",
		tags: [],
		reviewStatus: "needs-review",
		reviewer: "Sam",
	},

	// Housing (Mar)
	{
		id: "tx-mar-exp-1",
		date: "2026-03-01",
		payee: "Oakridge Properties",
		accountId: "acc-checking",
		accountName: "Joint Checking",
		kind: "expense",
		amountCents: -245000,
		categoryId: "cat-mortgage",
		categoryName: "Rent / Mortgage",
		categoryGroupId: "grp-housing",
		categoryGroupName: "Housing",
		flexBucket: "Fixed",
		member: "Shared",
		tags: ["essential"],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-mar-exp-2",
		date: "2026-03-06",
		payee: "ConEd Electric & Gas",
		accountId: "acc-checking",
		accountName: "Joint Checking",
		kind: "expense",
		amountCents: -21500,
		categoryId: "cat-utilities",
		categoryName: "Utilities",
		categoryGroupId: "grp-housing",
		categoryGroupName: "Housing",
		flexBucket: "Fixed",
		member: "Shared",
		tags: ["essential"],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-mar-exp-3",
		date: "2026-03-08",
		payee: "Sonic Fiber Internet",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -7500,
		categoryId: "cat-internet",
		categoryName: "Internet & Phone",
		categoryGroupId: "grp-housing",
		categoryGroupName: "Housing",
		flexBucket: "Fixed",
		member: "Shared",
		tags: ["essential"],
		reviewStatus: "reviewed",
	},

	// Food & Dining (Mar)
	{
		id: "tx-mar-exp-4",
		date: "2026-03-04",
		payee: "Trader Joe's",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -34200,
		categoryId: "cat-groceries",
		categoryName: "Groceries",
		categoryGroupId: "grp-food",
		categoryGroupName: "Food & Dining",
		flexBucket: "Flexible",
		member: "Shared",
		tags: ["essential"],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-mar-exp-5",
		date: "2026-03-17",
		payee: "Whole Foods Market",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -41800,
		categoryId: "cat-groceries",
		categoryName: "Groceries",
		categoryGroupId: "grp-food",
		categoryGroupName: "Food & Dining",
		flexBucket: "Flexible",
		member: "Sam",
		tags: ["essential"],
		reviewStatus: "needs-review",
		reviewer: "Alex",
	},
	{
		id: "tx-mar-exp-6",
		date: "2026-03-14",
		payee: "Osteria Mozza",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -26500,
		categoryId: "cat-dining",
		categoryName: "Restaurants & Bars",
		categoryGroupId: "grp-food",
		categoryGroupName: "Food & Dining",
		flexBucket: "Flexible",
		member: "Shared",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-mar-exp-7",
		date: "2026-03-21",
		payee: "Blue Bottle Coffee",
		accountId: "acc-alex",
		accountName: "Alex Checking",
		kind: "expense",
		amountCents: -7200,
		categoryId: "cat-coffee",
		categoryName: "Coffee Shops",
		categoryGroupId: "grp-food",
		categoryGroupName: "Food & Dining",
		flexBucket: "Flexible",
		member: "Alex",
		tags: [],
		reviewStatus: "reviewed",
	},

	// Auto & Transit (Mar)
	{
		id: "tx-mar-exp-8",
		date: "2026-03-05",
		payee: "Honda Financial Services",
		accountId: "acc-checking",
		accountName: "Joint Checking",
		kind: "expense",
		amountCents: -42500,
		categoryId: "cat-auto-loan",
		categoryName: "Auto Payment",
		categoryGroupId: "grp-transport",
		categoryGroupName: "Auto & Transit",
		flexBucket: "Fixed",
		member: "Shared",
		tags: ["essential"],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-mar-exp-9",
		date: "2026-03-11",
		payee: "Shell Fuel & Transit",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -18800,
		categoryId: "cat-gas",
		categoryName: "Gas & Parking",
		categoryGroupId: "grp-transport",
		categoryGroupName: "Auto & Transit",
		flexBucket: "Flexible",
		member: "Alex",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-mar-exp-10",
		date: "2026-03-19",
		payee: "GEICO Auto Insurance",
		accountId: "acc-checking",
		accountName: "Joint Checking",
		kind: "expense",
		amountCents: -16400,
		categoryId: "cat-insurance",
		categoryName: "Auto Insurance",
		categoryGroupId: "grp-transport",
		categoryGroupName: "Auto & Transit",
		flexBucket: "Fixed",
		member: "Shared",
		tags: ["essential"],
		reviewStatus: "reviewed",
	},

	// Everyday & Health (Mar)
	{
		id: "tx-mar-exp-11",
		date: "2026-03-07",
		payee: "One Medical & Pharmacy",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -19500,
		categoryId: "cat-health",
		categoryName: "Health & Dental",
		categoryGroupId: "grp-living",
		categoryGroupName: "Everyday & Health",
		flexBucket: "Non-Monthly",
		member: "Sam",
		tags: ["essential", "tax-deductible"],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-mar-exp-12",
		date: "2026-03-13",
		payee: "Equinox Fitness",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -21000,
		categoryId: "cat-fitness",
		categoryName: "Fitness & Wellness",
		categoryGroupId: "grp-living",
		categoryGroupName: "Everyday & Health",
		flexBucket: "Fixed",
		member: "Alex",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-mar-exp-13",
		date: "2026-03-18",
		payee: "Chewy Pet Supplies",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -13400,
		categoryId: "cat-pets",
		categoryName: "Pets",
		categoryGroupId: "grp-living",
		categoryGroupName: "Everyday & Health",
		flexBucket: "Flexible",
		member: "Shared",
		tags: [],
		reviewStatus: "needs-review",
		reviewer: "Sam",
	},

	// Lifestyle & Fun (Mar) — includes a POSITIVE INFLOW CATEGORY (Clothing & Gear net refund!)
	{
		id: "tx-mar-exp-14",
		date: "2026-03-09",
		payee: "Spotify / Apple / NYT",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -11800,
		categoryId: "cat-subs",
		categoryName: "Subscriptions",
		categoryGroupId: "grp-lifestyle",
		categoryGroupName: "Lifestyle & Fun",
		flexBucket: "Fixed",
		member: "Shared",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-mar-exp-15",
		date: "2026-03-16",
		payee: "Alamo Drafthouse & Live Nation",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -28500,
		categoryId: "cat-entertainment",
		categoryName: "Entertainment",
		categoryGroupId: "grp-lifestyle",
		categoryGroupName: "Lifestyle & Fun",
		flexBucket: "Flexible",
		member: "Sam",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-mar-exp-16",
		date: "2026-03-10",
		payee: "REI Co-op",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -9500,
		categoryId: "cat-clothing",
		categoryName: "Clothing & Gear",
		categoryGroupId: "grp-lifestyle",
		categoryGroupName: "Lifestyle & Fun",
		flexBucket: "Flexible",
		member: "Alex",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-mar-refund-1",
		date: "2026-03-23",
		payee: "Patagonia Return Refund",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: 24000, // Refund > spend => net +$145 Positive Inflow Category!
		categoryId: "cat-clothing",
		categoryName: "Clothing & Gear",
		categoryGroupId: "grp-lifestyle",
		categoryGroupName: "Lifestyle & Fun",
		flexBucket: "Flexible",
		member: "Alex",
		tags: [],
		reviewStatus: "needs-review",
		reviewer: "Alex",
		memo: "Returned winter shell jacket (net +$145 category refund)",
	},
	// Non-Monthly regular expense (Mar)
	{
		id: "tx-mar-exp-17",
		date: "2026-03-20",
		payee: "Ace Hardware & Home Depot",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -36200,
		categoryId: "cat-home-maint",
		categoryName: "Home Maintenance",
		categoryGroupId: "grp-housing",
		categoryGroupName: "Housing",
		flexBucket: "Non-Monthly",
		member: "Shared",
		tags: ["home-repair"],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-mar-exp-18",
		date: "2026-03-24",
		payee: "Apple Store — Work Monitor",
		accountId: "acc-alex",
		accountName: "Alex Checking",
		kind: "expense",
		amountCents: -54000,
		categoryId: "cat-electronics",
		categoryName: "Electronics & Office",
		categoryGroupId: "grp-lifestyle",
		categoryGroupName: "Lifestyle & Fun",
		flexBucket: "Non-Monthly",
		member: "Alex",
		tags: ["work-reimbursable", "tax-deductible"],
		reviewStatus: "needs-review",
		reviewer: "Alex",
	},

	// Spend from Goal (Forecast Mode — excluded by default, toggleable!)
	{
		id: "tx-mar-goal-1",
		date: "2026-03-25",
		payee: "Delta Air Lines — Lisbon Flights",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -185000,
		categoryId: "cat-travel",
		categoryName: "Vacation & Flights",
		categoryGroupId: "grp-travel",
		categoryGroupName: "Travel & Goals",
		flexBucket: "Non-Monthly",
		member: "Shared",
		tags: ["vacation"],
		goalName: "Europe Trip",
		isSpendFromGoal: true,
		reviewStatus: "reviewed",
		memo: "Funded via Spend from Goal (Europe Trip)",
	},

	// Excluded rows (Mar) — transfers, CC payment, pending, hidden
	{
		id: "tx-mar-xfer-1",
		date: "2026-03-02",
		payee: "Transfer: High-Yield Savings",
		accountId: "acc-checking",
		accountName: "Joint Checking",
		kind: "transfer",
		amountCents: -100000,
		categoryId: "cat-transfer",
		categoryName: "Transfer",
		categoryGroupId: "grp-transfer",
		categoryGroupName: "Transfer",
		member: "Shared",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-mar-cc-1",
		date: "2026-03-18",
		payee: "Payment: Sapphire Reserve",
		accountId: "acc-checking",
		accountName: "Joint Checking",
		kind: "cc-payment",
		amountCents: -245000,
		categoryId: "cat-cc",
		categoryName: "Credit Card Payment",
		categoryGroupId: "grp-transfer",
		categoryGroupName: "Transfer",
		member: "Shared",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-mar-pend-1",
		date: "2026-03-27",
		payee: "Whole Foods Market (Pending)",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -11840,
		categoryId: "cat-groceries",
		categoryName: "Groceries",
		categoryGroupId: "grp-food",
		categoryGroupName: "Food & Dining",
		flexBucket: "Flexible",
		member: "Shared",
		tags: [],
		isPending: true,
		reviewStatus: "needs-review",
	},
	{
		id: "tx-mar-hidden-1",
		date: "2026-03-19",
		payee: "Birthday Surprise Gift",
		accountId: "acc-alex",
		accountName: "Alex Checking",
		kind: "expense",
		amountCents: -12000,
		categoryId: "cat-entertainment",
		categoryName: "Entertainment",
		categoryGroupId: "grp-lifestyle",
		categoryGroupName: "Lifestyle & Fun",
		flexBucket: "Flexible",
		member: "Alex",
		tags: [],
		isHidden: true,
		reviewStatus: "reviewed",
	},

	// ===================== FEBRUARY 2026 (LAST MONTH — DEFICIT SCENARIO!) =====================
	{
		id: "tx-feb-inc-1",
		date: "2026-02-01",
		payee: "Acme Corp Payroll",
		accountId: "acc-checking",
		accountName: "Joint Checking",
		kind: "income",
		amountCents: 410000,
		categoryId: "inc-paycheck",
		categoryName: "Paycheck",
		categoryGroupId: "grp-income",
		categoryGroupName: "Income",
		member: "Alex",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-feb-inc-2",
		date: "2026-02-15",
		payee: "Acme Corp Payroll",
		accountId: "acc-checking",
		accountName: "Joint Checking",
		kind: "income",
		amountCents: 410000,
		categoryId: "inc-paycheck",
		categoryName: "Paycheck",
		categoryGroupId: "grp-income",
		categoryGroupName: "Income",
		member: "Alex",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-feb-inc-3",
		date: "2026-02-18",
		payee: "Northstar Design Co",
		accountId: "acc-alex",
		accountName: "Alex Checking",
		kind: "income",
		amountCents: 44000,
		categoryId: "inc-freelance",
		categoryName: "Freelance Consulting",
		categoryGroupId: "grp-income",
		categoryGroupName: "Income",
		member: "Sam",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-feb-inc-4",
		date: "2026-02-26",
		payee: "Ally Bank Interest",
		accountId: "acc-hys",
		accountName: "High-Yield Savings",
		kind: "income",
		amountCents: 16000,
		categoryId: "inc-interest",
		categoryName: "Dividends & Interest",
		categoryGroupId: "grp-income",
		categoryGroupName: "Income",
		member: "Shared",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-feb-exp-1",
		date: "2026-02-01",
		payee: "Oakridge Properties",
		accountId: "acc-checking",
		accountName: "Joint Checking",
		kind: "expense",
		amountCents: -245000,
		categoryId: "cat-mortgage",
		categoryName: "Rent / Mortgage",
		categoryGroupId: "grp-housing",
		categoryGroupName: "Housing",
		flexBucket: "Fixed",
		member: "Shared",
		tags: ["essential"],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-feb-exp-2",
		date: "2026-02-10",
		payee: "Metro HVAC Emergency Repair",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -285000,
		categoryId: "cat-home-maint",
		categoryName: "Home Maintenance",
		categoryGroupId: "grp-housing",
		categoryGroupName: "Housing",
		flexBucket: "Non-Monthly",
		member: "Shared",
		tags: ["home-repair", "essential"],
		reviewStatus: "reviewed",
		memo: "Replaced furnace blower motor",
	},
	{
		id: "tx-feb-exp-3",
		date: "2026-02-07",
		payee: "ConEd Electric & Gas",
		accountId: "acc-checking",
		accountName: "Joint Checking",
		kind: "expense",
		amountCents: -29000,
		categoryId: "cat-utilities",
		categoryName: "Utilities",
		categoryGroupId: "grp-housing",
		categoryGroupName: "Housing",
		flexBucket: "Fixed",
		member: "Shared",
		tags: ["essential"],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-feb-exp-4",
		date: "2026-02-12",
		payee: "Trader Joe's & Whole Foods",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -89000,
		categoryId: "cat-groceries",
		categoryName: "Groceries",
		categoryGroupId: "grp-food",
		categoryGroupName: "Food & Dining",
		flexBucket: "Flexible",
		member: "Shared",
		tags: ["essential"],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-feb-exp-5",
		date: "2026-02-14",
		payee: "Valentine's Dinner & Dining",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -48000,
		categoryId: "cat-dining",
		categoryName: "Restaurants & Bars",
		categoryGroupId: "grp-food",
		categoryGroupName: "Food & Dining",
		flexBucket: "Flexible",
		member: "Shared",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-feb-exp-6",
		date: "2026-02-05",
		payee: "Honda Financial Services",
		accountId: "acc-checking",
		accountName: "Joint Checking",
		kind: "expense",
		amountCents: -42500,
		categoryId: "cat-auto-loan",
		categoryName: "Auto Payment",
		categoryGroupId: "grp-transport",
		categoryGroupName: "Auto & Transit",
		flexBucket: "Fixed",
		member: "Shared",
		tags: ["essential"],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-feb-exp-7",
		date: "2026-02-16",
		payee: "Les Schwab — 4 New Tires",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -112000,
		categoryId: "cat-gas",
		categoryName: "Auto Maintenance & Gas",
		categoryGroupId: "grp-transport",
		categoryGroupName: "Auto & Transit",
		flexBucket: "Non-Monthly",
		member: "Alex",
		tags: ["essential"],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-feb-exp-8",
		date: "2026-02-19",
		payee: "Pacific Dental — Crown",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -128000,
		categoryId: "cat-health",
		categoryName: "Health & Dental",
		categoryGroupId: "grp-living",
		categoryGroupName: "Everyday & Health",
		flexBucket: "Non-Monthly",
		member: "Sam",
		tags: ["essential", "tax-deductible"],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-feb-exp-9",
		date: "2026-02-22",
		payee: "Subscriptions & Weekend Fun",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -55500,
		categoryId: "cat-entertainment",
		categoryName: "Entertainment",
		categoryGroupId: "grp-lifestyle",
		categoryGroupName: "Lifestyle & Fun",
		flexBucket: "Flexible",
		member: "Sam",
		tags: [],
		reviewStatus: "reviewed",
	},

	// ===================== JANUARY 2026 (FOR 3-MONTH / YTD ROLLUPS) =====================
	{
		id: "tx-jan-inc-1",
		date: "2026-01-01",
		payee: "Acme Corp Payroll",
		accountId: "acc-checking",
		accountName: "Joint Checking",
		kind: "income",
		amountCents: 820000,
		categoryId: "inc-paycheck",
		categoryName: "Paycheck",
		categoryGroupId: "grp-income",
		categoryGroupName: "Income",
		member: "Alex",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-jan-inc-2",
		date: "2026-01-20",
		payee: "Northstar Design Co",
		accountId: "acc-alex",
		accountName: "Alex Checking",
		kind: "income",
		amountCents: 120000,
		categoryId: "inc-freelance",
		categoryName: "Freelance Consulting",
		categoryGroupId: "grp-income",
		categoryGroupName: "Income",
		member: "Sam",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-jan-exp-1",
		date: "2026-01-01",
		payee: "Oakridge Properties",
		accountId: "acc-checking",
		accountName: "Joint Checking",
		kind: "expense",
		amountCents: -245000,
		categoryId: "cat-mortgage",
		categoryName: "Rent / Mortgage",
		categoryGroupId: "grp-housing",
		categoryGroupName: "Housing",
		flexBucket: "Fixed",
		member: "Shared",
		tags: ["essential"],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-jan-exp-2",
		date: "2026-01-12",
		payee: "Groceries & Dining",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -112000,
		categoryId: "cat-groceries",
		categoryName: "Groceries",
		categoryGroupId: "grp-food",
		categoryGroupName: "Food & Dining",
		flexBucket: "Flexible",
		member: "Shared",
		tags: ["essential"],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-jan-exp-3",
		date: "2026-01-15",
		payee: "Honda Financial Services",
		accountId: "acc-checking",
		accountName: "Joint Checking",
		kind: "expense",
		amountCents: -68000,
		categoryId: "cat-auto-loan",
		categoryName: "Auto Payment",
		categoryGroupId: "grp-transport",
		categoryGroupName: "Auto & Transit",
		flexBucket: "Fixed",
		member: "Shared",
		tags: ["essential"],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-jan-exp-4",
		date: "2026-01-18",
		payee: "Health, Wellness & Pets",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -54000,
		categoryId: "cat-health",
		categoryName: "Health & Dental",
		categoryGroupId: "grp-living",
		categoryGroupName: "Everyday & Health",
		flexBucket: "Flexible",
		member: "Sam",
		tags: [],
		reviewStatus: "reviewed",
	},
	{
		id: "tx-jan-exp-5",
		date: "2026-01-24",
		payee: "Winter Ski Pass & Dining",
		accountId: "acc-sapphire",
		accountName: "Sapphire Reserve",
		kind: "expense",
		amountCents: -79000,
		categoryId: "cat-entertainment",
		categoryName: "Entertainment",
		categoryGroupId: "grp-lifestyle",
		categoryGroupName: "Lifestyle & Fun",
		flexBucket: "Flexible",
		member: "Shared",
		tags: ["vacation"],
		reviewStatus: "reviewed",
	},
];

export const RECURRING_ITEMS: RecurringItem[] = [
	{
		id: "rec-1",
		payee: "Oakridge Properties",
		category: "Rent / Mortgage",
		dueDate: "Mar 01",
		expectedCents: -245000,
		actualCents: -245000,
		status: "paid",
		autoPost: true,
		kind: "bill",
	},
	{
		id: "rec-2",
		payee: "ConEd Electric & Gas",
		category: "Utilities",
		dueDate: "Mar 06",
		expectedCents: -19700,
		actualCents: -21500,
		status: "changed",
		autoPost: false,
		kind: "bill",
	},
	{
		id: "rec-3",
		payee: "Spotify Family",
		category: "Subscriptions",
		dueDate: "Mar 24",
		expectedCents: -1999,
		status: "missed",
		autoPost: false,
		kind: "bill",
	},
	{
		id: "rec-4",
		payee: "Sonic Fiber Internet",
		category: "Internet & Phone",
		dueDate: "Mar 27",
		expectedCents: -7500,
		status: "due-awaiting",
		autoPost: true,
		kind: "bill",
	},
	{
		id: "rec-5",
		payee: "Acme Corp Payroll",
		category: "Paycheck",
		dueDate: "Apr 01",
		expectedCents: 410000,
		status: "upcoming",
		autoPost: true,
		kind: "income",
	},
];

export const GOALS_SUMMARY: GoalSummary[] = [
	{
		id: "goal-efund",
		name: "Emergency Fund",
		kind: "save-up",
		currentCents: 1640000,
		targetCents: 2000000,
		monthlyPlannedCents: 60000,
		status: "On track",
		color: "#10b981",
	},
	{
		id: "goal-europe",
		name: "Europe Trip (Lisbon)",
		kind: "save-up",
		currentCents: 384000,
		targetCents: 600000,
		monthlyPlannedCents: 45000,
		status: "Ahead",
		color: "#3b82f6",
	},
	{
		id: "goal-auto",
		name: "Honda CR-V Pay Down",
		kind: "pay-down",
		currentCents: 840000,
		targetCents: 1850000,
		monthlyPlannedCents: 57500,
		status: "On track",
		color: "#8b5cf6",
	},
];

export const NET_WORTH_SERIES = [
	{ month: "Oct", valueCents: 16820000 },
	{ month: "Nov", valueCents: 17190000 },
	{ month: "Dec", valueCents: 17540000 },
	{ month: "Jan", valueCents: 18110000 },
	{ month: "Feb", valueCents: 17983000 },
	{ month: "Mar", valueCents: 18465000 },
];

export const CASH_FLOW_TREND_SERIES = [
	{ month: "Oct", incomeCents: 910000, expenseCents: 685000 },
	{ month: "Nov", incomeCents: 935000, expenseCents: 742000 },
	{ month: "Dec", incomeCents: 1020000, expenseCents: 865000 },
	{ month: "Jan", incomeCents: 940000, expenseCents: 558000 },
	{ month: "Feb", incomeCents: 880000, expenseCents: 1034000 },
	{ month: "Mar", incomeCents: 945000, expenseCents: 682000 },
];

export function emptyIncludeExclude<
	T extends string = string,
>(): IncludeExclude<T> {
	return { include: [], exclude: [] };
}

export function presetToDates(preset: DatePreset): {
	startDate: string;
	endDate: string;
} {
	switch (preset) {
		case "this-month":
			return { startDate: "2026-03-01", endDate: "2026-03-31" };
		case "last-month":
			return { startDate: "2026-02-01", endDate: "2026-02-28" };
		case "last-3-months":
		case "ytd":
			return { startDate: "2026-01-01", endDate: "2026-03-31" };
		default:
			return { startDate: "2026-03-01", endDate: "2026-03-31" };
	}
}

export function createDefaultFilters(
	preset: DatePreset = "this-month",
): CashFlowFilters {
	const { startDate, endDate } = presetToDates(preset);
	return {
		preset,
		startDate,
		endDate,
		accounts: emptyIncludeExclude(),
		categoryGroups: emptyIncludeExclude(),
		payees: emptyIncludeExclude(),
		tags: emptyIncludeExclude(),
		tagMatchMode: "ANY",
		members: emptyIncludeExclude<MemberTag>(),
		flexBuckets: emptyIncludeExclude<FlexBucket>(),
		goals: emptyIncludeExclude(),
		includeSpendFromGoal: false,
	};
}

export const INITIAL_SAVED_REPORTS: SavedReport[] = [
	{
		id: "sr-monthly",
		name: "Monthly Household Cash Flow",
		description: "Full Budget Account flow grouped by Group → Category",
		grouping: "group-to-category",
		filters: createDefaultFilters("this-month"),
		updatedBy: "Alex",
	},
	{
		id: "sr-feb-deficit",
		name: "Feb Deficit Diagnostic",
		description:
			"Demonstrates left-side Deficit balancing node when Expenses > Income",
		grouping: "category-group",
		filters: createDefaultFilters("last-month"),
		updatedBy: "Sam",
	},
	{
		id: "sr-discretionary",
		name: "Discretionary (Excl. Housing)",
		description: "Excludes Housing group to spotlight variable spending",
		grouping: "category",
		filters: {
			...createDefaultFilters("this-month"),
			categoryGroups: { include: [], exclude: ["grp-housing"] },
		},
		updatedBy: "Alex",
	},
	{
		id: "sr-q1-flex",
		name: "Q1 Flex Buckets + Goal Spend",
		description:
			"Forecast Mode Fixed/Flexible/Non-Monthly view including Spend from Goal",
		grouping: "flex-bucket",
		filters: {
			...createDefaultFilters("last-3-months"),
			includeSpendFromGoal: true,
		},
		updatedBy: "Sam",
	},
];

export function createDefaultWidgets(
	mode: BudgetMode,
): DashboardWidgetConfig[] {
	if (mode === "zero-based") {
		return [
			{
				id: "budget-snapshot",
				label: "Budget Snapshot",
				description:
					"Ready to Assign, overspent/underfunded alerts, Targets Summary",
				visible: true,
				modeScope: "both",
			},
			{
				id: "upcoming-recurring",
				label: "Upcoming Recurring",
				description:
					"Scheduled bills & income with 4-state confirmation badges",
				visible: true,
				modeScope: "both",
			},
			{
				id: "recent-transactions",
				label: "Recent Transactions",
				description: "Latest register activity with Review Queue shortcut",
				visible: true,
				modeScope: "both",
			},
			{
				id: "cash-flow",
				label: "Cash Flow / Spending Trend",
				description: "Monthly income vs. expenses bar chart & savings rate",
				visible: true,
				modeScope: "both",
			},
			{
				id: "net-worth",
				label: "Net Worth",
				description:
					"Combined trend across Budget, Loan, Investment & Tracking accounts",
				visible: true,
				modeScope: "both",
			},
			{
				id: "investments-summary",
				label: "Investments Summary",
				description:
					"Portfolio value, day change & asset allocation (auto-shown when ≥1 Investment Account)",
				visible: true,
				modeScope: "both",
				requiresInvestments: true,
			},
			{
				id: "goals-progress",
				label: "Goals Progress",
				description: "Forecast Mode only (Save Up & Pay Down goals)",
				visible: false,
				modeScope: "forecast",
			},
		];
	}

	return [
		{
			id: "budget-snapshot",
			label: "Budget Snapshot",
			description: "Left to Budget, Flex Budget pacing bar & day-of-month tick",
			visible: true,
			modeScope: "both",
		},
		{
			id: "net-worth",
			label: "Net Worth",
			description:
				"Combined trend across Budget, Loan, Investment & Tracking accounts",
			visible: true,
			modeScope: "both",
		},
		{
			id: "cash-flow",
			label: "Cash Flow / Spending Trend",
			description: "Monthly income vs. expenses bar chart & savings rate",
			visible: true,
			modeScope: "both",
		},
		{
			id: "goals-progress",
			label: "Goals Progress",
			description: "Save Up & Pay Down funded progress and monthly plan",
			visible: true,
			modeScope: "forecast",
		},
		{
			id: "upcoming-recurring",
			label: "Upcoming Recurring",
			description: "Scheduled bills & income with 4-state confirmation badges",
			visible: true,
			modeScope: "both",
		},
		{
			id: "recent-transactions",
			label: "Recent Transactions",
			description: "Latest register activity with Review Queue shortcut",
			visible: true,
			modeScope: "both",
		},
		{
			id: "investments-summary",
			label: "Investments Summary",
			description:
				"Portfolio value, day change & asset allocation (auto-shown when ≥1 Investment Account)",
			visible: true,
			modeScope: "both",
			requiresInvestments: true,
		},
	];
}

function matchesIncludeExclude<T extends string>(
	value: T | undefined,
	filter: IncludeExclude<T>,
): boolean {
	if (
		filter.include.length > 0 &&
		(!value || !filter.include.includes(value))
	) {
		return false;
	}
	if (filter.exclude.length > 0 && value && filter.exclude.includes(value)) {
		return false;
	}
	return true;
}

export function countActiveFilters(
	filters: CashFlowFilters,
	mode: BudgetMode,
): number {
	let count = 0;
	count += filters.accounts.include.length + filters.accounts.exclude.length;
	count +=
		filters.categoryGroups.include.length +
		filters.categoryGroups.exclude.length;
	count += filters.payees.include.length + filters.payees.exclude.length;
	count += filters.tags.include.length + filters.tags.exclude.length;
	count += filters.members.include.length + filters.members.exclude.length;
	if (mode === "forecast") {
		count +=
			filters.flexBuckets.include.length + filters.flexBuckets.exclude.length;
		count += filters.goals.include.length + filters.goals.exclude.length;
		if (filters.includeSpendFromGoal) count += 1;
	}
	return count;
}

export function computeCashFlow(
	transactions: ProtoTransaction[],
	filters: CashFlowFilters,
	grouping: SankeyGrouping,
	mode: BudgetMode,
): CashFlowComputation {
	const excludedCounts = {
		transfers: 0,
		ccPayments: 0,
		pending: 0,
		hidden: 0,
		spendFromGoal: 0,
		spendFromGoalCents: 0,
	};

	const inDateRange = transactions.filter(
		(tx) => tx.date >= filters.startDate && tx.date <= filters.endDate,
	);

	const filtered: ProtoTransaction[] = [];
	for (const tx of inDateRange) {
		if (tx.kind === "transfer") {
			excludedCounts.transfers += 1;
			continue;
		}
		if (tx.kind === "cc-payment") {
			excludedCounts.ccPayments += 1;
			continue;
		}
		if (tx.isPending) {
			excludedCounts.pending += 1;
			continue;
		}
		if (tx.isHidden) {
			excludedCounts.hidden += 1;
			continue;
		}
		if (tx.isSpendFromGoal) {
			if (mode === "zero-based" || !filters.includeSpendFromGoal) {
				excludedCounts.spendFromGoal += 1;
				excludedCounts.spendFromGoalCents += Math.abs(tx.amountCents);
				continue;
			}
		}

		// Apply universal Include / Exclude filters
		if (!matchesIncludeExclude(tx.accountId, filters.accounts)) continue;
		if (
			tx.kind === "expense" &&
			!matchesIncludeExclude(tx.categoryGroupId, filters.categoryGroups)
		) {
			continue;
		}
		if (!matchesIncludeExclude(tx.payee, filters.payees)) continue;
		if (!matchesIncludeExclude(tx.member, filters.members)) continue;
		if (mode === "forecast" && tx.kind === "expense") {
			if (!matchesIncludeExclude(tx.flexBucket, filters.flexBuckets)) continue;
			if (!matchesIncludeExclude(tx.goalName, filters.goals)) continue;
		}
		if (filters.tags.include.length > 0) {
			const ok =
				filters.tagMatchMode === "ALL"
					? filters.tags.include.every((t) => tx.tags.includes(t))
					: filters.tags.include.some((t) => tx.tags.includes(t));
			if (!ok) continue;
		}
		if (filters.tags.exclude.length > 0) {
			if (filters.tags.exclude.some((t) => tx.tags.includes(t))) continue;
		}

		filtered.push(tx);
	}

	// 1. Income grouping (Forecast Mode => Income Categories; Zero-Based => Top Payees + Other Income)
	const incomeTxs = filtered.filter(
		(tx) => tx.kind === "income" && tx.amountCents > 0,
	);
	const incomeBuckets = new Map<
		string,
		{ id: string; label: string; cents: number; txs: ProtoTransaction[] }
	>();

	for (const tx of incomeTxs) {
		const key = mode === "forecast" ? tx.categoryId : `payee:${tx.payee}`;
		const label = mode === "forecast" ? tx.categoryName : tx.payee;
		const existing = incomeBuckets.get(key);
		if (existing) {
			existing.cents += tx.amountCents;
			existing.txs.push(tx);
		} else {
			incomeBuckets.set(key, {
				id: `in:${key}`,
				label,
				cents: tx.amountCents,
				txs: [tx],
			});
		}
	}

	let incomeList = Array.from(incomeBuckets.values()).sort(
		(a, b) => b.cents - a.cents,
	);
	// Zero-Based caps to top 3 payees + Other Income when > 4
	if (mode === "zero-based" && incomeList.length > 4) {
		const top = incomeList.slice(0, 3);
		const rest = incomeList.slice(3);
		const restCents = rest.reduce((s, r) => s + r.cents, 0);
		const restTxs = rest.flatMap((r) => r.txs);
		incomeList = [
			...top,
			{
				id: "in:other-payees",
				label: `Other Income (${rest.length} payees)`,
				cents: restCents,
				txs: restTxs,
			},
		];
	}

	const totalIncomeCents = incomeList.reduce((s, i) => s + i.cents, 0);

	// 2. Expense grouping with ADR-0002 refund netting & Positive Inflow Categories callout
	const expenseTxs = filtered.filter((tx) => tx.kind === "expense");
	const byCategory = new Map<
		string,
		{
			categoryId: string;
			categoryName: string;
			categoryGroupId: string;
			categoryGroupName: string;
			flexBucket: FlexBucket;
			netCents: number; // negative = net outflow, positive = net refund
			txs: ProtoTransaction[];
		}
	>();

	for (const tx of expenseTxs) {
		const existing = byCategory.get(tx.categoryId);
		if (existing) {
			existing.netCents += tx.amountCents;
			existing.txs.push(tx);
		} else {
			byCategory.set(tx.categoryId, {
				categoryId: tx.categoryId,
				categoryName: tx.categoryName,
				categoryGroupId: tx.categoryGroupId,
				categoryGroupName: tx.categoryGroupName,
				flexBucket: tx.flexBucket ?? "Flexible",
				netCents: tx.amountCents,
				txs: [tx],
			});
		}
	}

	const positiveInflowCategories: PositiveInflowCategory[] = [];
	const netExpenseCategories: Array<{
		categoryId: string;
		categoryName: string;
		categoryGroupId: string;
		categoryGroupName: string;
		flexBucket: FlexBucket;
		outflowCents: number;
		txs: ProtoTransaction[];
	}> = [];

	for (const cat of byCategory.values()) {
		if (cat.netCents > 0) {
			positiveInflowCategories.push({
				categoryId: cat.categoryId,
				categoryName: cat.categoryName,
				categoryGroupName: cat.categoryGroupName,
				netCents: cat.netCents,
				transactions: cat.txs,
			});
		} else if (cat.netCents < 0) {
			netExpenseCategories.push({
				categoryId: cat.categoryId,
				categoryName: cat.categoryName,
				categoryGroupId: cat.categoryGroupId,
				categoryGroupName: cat.categoryGroupName,
				flexBucket: cat.flexBucket,
				outflowCents: Math.abs(cat.netCents),
				txs: cat.txs,
			});
		}
	}

	const totalExpenseCents = netExpenseCategories.reduce(
		(s, c) => s + c.outflowCents,
		0,
	);
	const netCashFlowCents = totalIncomeCents - totalExpenseCents;
	const isDeficit = netCashFlowCents < 0;
	const deficitCents = isDeficit ? Math.abs(netCashFlowCents) : 0;
	const surplusCents = isDeficit ? 0 : netCashFlowCents;
	const totalFlowCents = Math.max(totalIncomeCents, totalExpenseCents);
	const savingsRatePct =
		totalIncomeCents > 0 ? (netCashFlowCents / totalIncomeCents) * 100 : 0;

	// Build Sankey graph
	const effectiveGrouping: SankeyGrouping =
		grouping === "flex-bucket" && mode === "zero-based"
			? "category-group"
			: grouping;

	const nodes: SankeyNodeData[] = [];
	const links: SankeyLinkData[] = [];

	// Column 0: Income sources (+ optional Deficit balancing node)
	incomeList.forEach((inc, idx) => {
		nodes.push({
			id: inc.id,
			label: inc.label,
			sublabel: mode === "forecast" ? "Income Category" : "Payee Inflow",
			column: 0,
			valueCents: inc.cents,
			color: INCOME_COLORS[idx % INCOME_COLORS.length] ?? "#10b981",
			kind: "income",
			percentOfFlow:
				totalFlowCents > 0 ? (inc.cents / totalFlowCents) * 100 : 0,
			transactions: inc.txs,
		});
	});

	if (isDeficit && deficitCents > 0) {
		nodes.push({
			id: "in:deficit",
			label: "Deficit (From Cash / Savings)",
			sublabel: "Balancing inflow",
			column: 0,
			valueCents: deficitCents,
			color: "#e11d48",
			kind: "deficit",
			percentOfFlow:
				totalFlowCents > 0 ? (deficitCents / totalFlowCents) * 100 : 0,
			transactions: expenseTxs,
		});
	}

	// Column 1: Central Cash Flow Pool
	const poolId = "pool:cash-flow";
	nodes.push({
		id: poolId,
		label: isDeficit ? "Total Cash Outflow" : "Total Cash Flow",
		sublabel: isDeficit ? "Income + Deficit" : "Income Pool",
		column: 1,
		valueCents: totalFlowCents,
		color: "#475569",
		kind: "pool",
		percentOfFlow: 100,
		transactions: filtered,
	});

	// Connect Column 0 -> Pool
	for (const src of nodes.filter((n) => n.column === 0)) {
		links.push({
			id: `link:${src.id}->${poolId}`,
			sourceId: src.id,
			targetId: poolId,
			valueCents: src.valueCents,
			color: src.color,
			label: `${src.label} → Cash Pool`,
			transactions: src.transactions,
		});
	}

	let columnTitles: string[] = [];

	if (effectiveGrouping === "category-group") {
		columnTitles = [
			mode === "forecast" ? "Income Categories" : "Income Payees",
			"Cash Pool",
			"Category Groups & Savings",
		];
		const groupMap = new Map<
			string,
			{ id: string; name: string; cents: number; txs: ProtoTransaction[] }
		>();
		for (const cat of netExpenseCategories) {
			const ex = groupMap.get(cat.categoryGroupId);
			if (ex) {
				ex.cents += cat.outflowCents;
				ex.txs.push(...cat.txs);
			} else {
				groupMap.set(cat.categoryGroupId, {
					id: cat.categoryGroupId,
					name: cat.categoryGroupName,
					cents: cat.outflowCents,
					txs: [...cat.txs],
				});
			}
		}
		const groups = Array.from(groupMap.values()).sort(
			(a, b) => b.cents - a.cents,
		);
		for (const grp of groups) {
			const nodeId = `grp:${grp.id}`;
			const color = GROUP_COLORS[grp.id] ?? "#64748b";
			nodes.push({
				id: nodeId,
				label: grp.name,
				sublabel: "Category Group",
				column: 2,
				valueCents: grp.cents,
				color,
				kind: "group",
				groupId: grp.id,
				percentOfFlow:
					totalFlowCents > 0 ? (grp.cents / totalFlowCents) * 100 : 0,
				transactions: grp.txs,
			});
			links.push({
				id: `link:${poolId}->${nodeId}`,
				sourceId: poolId,
				targetId: nodeId,
				valueCents: grp.cents,
				color,
				label: `Cash Pool → ${grp.name}`,
				transactions: grp.txs,
			});
		}
		if (!isDeficit && surplusCents > 0) {
			nodes.push({
				id: "out:net-savings",
				label: "Net Savings",
				sublabel: `${savingsRatePct.toFixed(1)}% savings rate`,
				column: 2,
				valueCents: surplusCents,
				color: "#10b981",
				kind: "savings",
				percentOfFlow:
					totalFlowCents > 0 ? (surplusCents / totalFlowCents) * 100 : 0,
				transactions: incomeTxs,
			});
			links.push({
				id: `link:${poolId}->out:net-savings`,
				sourceId: poolId,
				targetId: "out:net-savings",
				valueCents: surplusCents,
				color: "#10b981",
				label: "Cash Pool → Net Savings",
				transactions: incomeTxs,
			});
		}
	} else if (effectiveGrouping === "category") {
		columnTitles = [
			mode === "forecast" ? "Income Categories" : "Income Payees",
			"Cash Pool",
			"Categories & Savings",
		];
		const sortedCats = [...netExpenseCategories].sort(
			(a, b) => b.outflowCents - a.outflowCents,
		);
		for (const cat of sortedCats) {
			const nodeId = `cat:${cat.categoryId}`;
			const color = GROUP_COLORS[cat.categoryGroupId] ?? "#64748b";
			nodes.push({
				id: nodeId,
				label: cat.categoryName,
				sublabel: cat.categoryGroupName,
				column: 2,
				valueCents: cat.outflowCents,
				color,
				kind: "category",
				groupId: cat.categoryGroupId,
				percentOfFlow:
					totalFlowCents > 0 ? (cat.outflowCents / totalFlowCents) * 100 : 0,
				transactions: cat.txs,
			});
			links.push({
				id: `link:${poolId}->${nodeId}`,
				sourceId: poolId,
				targetId: nodeId,
				valueCents: cat.outflowCents,
				color,
				label: `Cash Pool → ${cat.categoryName}`,
				transactions: cat.txs,
			});
		}
		if (!isDeficit && surplusCents > 0) {
			nodes.push({
				id: "out:net-savings",
				label: "Net Savings",
				sublabel: `${savingsRatePct.toFixed(1)}% savings rate`,
				column: 2,
				valueCents: surplusCents,
				color: "#10b981",
				kind: "savings",
				percentOfFlow:
					totalFlowCents > 0 ? (surplusCents / totalFlowCents) * 100 : 0,
				transactions: incomeTxs,
			});
			links.push({
				id: `link:${poolId}->out:net-savings`,
				sourceId: poolId,
				targetId: "out:net-savings",
				valueCents: surplusCents,
				color: "#10b981",
				label: "Cash Pool → Net Savings",
				transactions: incomeTxs,
			});
		}
	} else if (effectiveGrouping === "group-to-category") {
		columnTitles = [
			mode === "forecast" ? "Income Categories" : "Income Payees",
			"Cash Pool",
			"Category Groups",
			"Categories",
		];
		const groupMap = new Map<
			string,
			{
				id: string;
				name: string;
				cents: number;
				txs: ProtoTransaction[];
				cats: typeof netExpenseCategories;
			}
		>();
		for (const cat of netExpenseCategories) {
			const ex = groupMap.get(cat.categoryGroupId);
			if (ex) {
				ex.cents += cat.outflowCents;
				ex.txs.push(...cat.txs);
				ex.cats.push(cat);
			} else {
				groupMap.set(cat.categoryGroupId, {
					id: cat.categoryGroupId,
					name: cat.categoryGroupName,
					cents: cat.outflowCents,
					txs: [...cat.txs],
					cats: [cat],
				});
			}
		}
		const groups = Array.from(groupMap.values()).sort(
			(a, b) => b.cents - a.cents,
		);
		for (const grp of groups) {
			const grpNodeId = `grp:${grp.id}`;
			const color = GROUP_COLORS[grp.id] ?? "#64748b";
			nodes.push({
				id: grpNodeId,
				label: grp.name,
				sublabel: `${grp.cats.length} categories`,
				column: 2,
				valueCents: grp.cents,
				color,
				kind: "group",
				groupId: grp.id,
				percentOfFlow:
					totalFlowCents > 0 ? (grp.cents / totalFlowCents) * 100 : 0,
				transactions: grp.txs,
			});
			links.push({
				id: `link:${poolId}->${grpNodeId}`,
				sourceId: poolId,
				targetId: grpNodeId,
				valueCents: grp.cents,
				color,
				label: `Cash Pool → ${grp.name}`,
				transactions: grp.txs,
			});

			const sortedCats = [...grp.cats].sort(
				(a, b) => b.outflowCents - a.outflowCents,
			);
			for (const cat of sortedCats) {
				const catNodeId = `cat:${cat.categoryId}`;
				nodes.push({
					id: catNodeId,
					label: cat.categoryName,
					sublabel: grp.name,
					column: 3,
					valueCents: cat.outflowCents,
					color,
					kind: "category",
					groupId: grp.id,
					percentOfFlow:
						totalFlowCents > 0 ? (cat.outflowCents / totalFlowCents) * 100 : 0,
					transactions: cat.txs,
				});
				links.push({
					id: `link:${grpNodeId}->${catNodeId}`,
					sourceId: grpNodeId,
					targetId: catNodeId,
					valueCents: cat.outflowCents,
					color,
					label: `${grp.name} → ${cat.categoryName}`,
					transactions: cat.txs,
				});
			}
		}
		if (!isDeficit && surplusCents > 0) {
			nodes.push({
				id: "out:net-savings",
				label: "Net Savings",
				sublabel: `${savingsRatePct.toFixed(1)}% savings rate`,
				column: 2,
				valueCents: surplusCents,
				color: "#10b981",
				kind: "savings",
				percentOfFlow:
					totalFlowCents > 0 ? (surplusCents / totalFlowCents) * 100 : 0,
				transactions: incomeTxs,
			});
			links.push({
				id: `link:${poolId}->out:net-savings`,
				sourceId: poolId,
				targetId: "out:net-savings",
				valueCents: surplusCents,
				color: "#10b981",
				label: "Cash Pool → Net Savings",
				transactions: incomeTxs,
			});
		}
	} else {
		// Flex Bucket (Forecast Mode)
		columnTitles = [
			"Income Categories",
			"Cash Pool",
			"Flex Buckets",
			"Category Groups",
		];
		const bucketOrder: FlexBucket[] = ["Fixed", "Flexible", "Non-Monthly"];
		for (const bucket of bucketOrder) {
			const bucketCats = netExpenseCategories.filter(
				(c) => c.flexBucket === bucket,
			);
			const bucketCents = bucketCats.reduce((s, c) => s + c.outflowCents, 0);
			if (bucketCents <= 0) continue;
			const bucketNodeId = `bucket:${bucket}`;
			const bColor = BUCKET_COLORS[bucket];
			const bucketTxs = bucketCats.flatMap((c) => c.txs);
			nodes.push({
				id: bucketNodeId,
				label: bucket,
				sublabel: "Flex Bucket",
				column: 2,
				valueCents: bucketCents,
				color: bColor,
				kind: "bucket",
				percentOfFlow:
					totalFlowCents > 0 ? (bucketCents / totalFlowCents) * 100 : 0,
				transactions: bucketTxs,
			});
			links.push({
				id: `link:${poolId}->${bucketNodeId}`,
				sourceId: poolId,
				targetId: bucketNodeId,
				valueCents: bucketCents,
				color: bColor,
				label: `Cash Pool → ${bucket}`,
				transactions: bucketTxs,
			});

			// Sub-group by Category Group into column 3
			const byGrp = new Map<
				string,
				{ name: string; cents: number; txs: ProtoTransaction[] }
			>();
			for (const cat of bucketCats) {
				const ex = byGrp.get(cat.categoryGroupId);
				if (ex) {
					ex.cents += cat.outflowCents;
					ex.txs.push(...cat.txs);
				} else {
					byGrp.set(cat.categoryGroupId, {
						name: cat.categoryGroupName,
						cents: cat.outflowCents,
						txs: [...cat.txs],
					});
				}
			}
			for (const [grpId, grpData] of byGrp.entries()) {
				const targetId = `grp:${grpId}`;
				const grpColor = GROUP_COLORS[grpId] ?? "#64748b";
				const existingTarget = nodes.find((n) => n.id === targetId);
				if (existingTarget) {
					existingTarget.valueCents += grpData.cents;
					existingTarget.transactions = [
						...existingTarget.transactions,
						...grpData.txs,
					];
					existingTarget.percentOfFlow =
						totalFlowCents > 0
							? (existingTarget.valueCents / totalFlowCents) * 100
							: 0;
				} else {
					nodes.push({
						id: targetId,
						label: grpData.name,
						sublabel: "Category Group",
						column: 3,
						valueCents: grpData.cents,
						color: grpColor,
						kind: "group",
						groupId: grpId,
						percentOfFlow:
							totalFlowCents > 0 ? (grpData.cents / totalFlowCents) * 100 : 0,
						transactions: grpData.txs,
					});
				}
				links.push({
					id: `link:${bucketNodeId}->${targetId}`,
					sourceId: bucketNodeId,
					targetId,
					valueCents: grpData.cents,
					color: bColor,
					label: `${bucket} → ${grpData.name}`,
					transactions: grpData.txs,
				});
			}
		}

		if (!isDeficit && surplusCents > 0) {
			nodes.push({
				id: "out:net-savings",
				label: "Net Savings",
				sublabel: `${savingsRatePct.toFixed(1)}% savings rate`,
				column: 2,
				valueCents: surplusCents,
				color: "#10b981",
				kind: "savings",
				percentOfFlow:
					totalFlowCents > 0 ? (surplusCents / totalFlowCents) * 100 : 0,
				transactions: incomeTxs,
			});
			links.push({
				id: `link:${poolId}->out:net-savings`,
				sourceId: poolId,
				targetId: "out:net-savings",
				valueCents: surplusCents,
				color: "#10b981",
				label: "Cash Pool → Net Savings",
				transactions: incomeTxs,
			});
		}
	}

	// Comparison KPIs vs prior period
	const comparison =
		filters.preset === "last-month"
			? {
					label: "vs. Jan 2026",
					incomeDeltaPct: -6.4,
					expenseDeltaPct: 85.3,
					netDeltaCents: -536000,
					savingsRateDeltaPts: -58.1,
				}
			: filters.preset === "last-3-months" || filters.preset === "ytd"
				? {
						label: "vs. Q4 2025",
						incomeDeltaPct: 3.1,
						expenseDeltaPct: -4.2,
						netDeltaCents: 184000,
						savingsRateDeltaPts: 5.4,
					}
				: {
						label: "vs. Feb 2026",
						incomeDeltaPct: 7.4,
						expenseDeltaPct: -34.0,
						netDeltaCents: 417000,
						savingsRateDeltaPts: 45.3,
					};

	return {
		totalIncomeCents,
		totalExpenseCents,
		netCashFlowCents,
		savingsRatePct,
		isDeficit,
		deficitCents,
		surplusCents,
		totalFlowCents,
		positiveInflowCategories,
		excludedCounts,
		nodes,
		links,
		columnTitles,
		filteredTransactions: filtered,
		comparison,
	};
}

export interface CashFlowPrototypeState {
	mode: BudgetMode;
	role: BudgetRole;
	surface: PrototypeSurface;
	viewportPreview: ViewportPreview;
	hideAmounts: boolean;
	hasInvestments: boolean;
	defaultLandingOverride: "auto" | "dashboard" | "budget";
	grouping: SankeyGrouping;
	filters: CashFlowFilters;
	savedReports: SavedReport[];
	activeSavedReportId: string | null;
	drillDown: DrillDownSelection | null;
	widgets: DashboardWidgetConfig[];
	reviewedTxIds: string[];
	toastMessage: string | null;
}

export interface CashFlowPrototypeActions {
	setMode: (mode: BudgetMode) => void;
	setRole: (role: BudgetRole) => void;
	setSurface: (surface: PrototypeSurface) => void;
	setViewportPreview: (vp: ViewportPreview) => void;
	toggleHideAmounts: () => void;
	toggleHasInvestments: () => void;
	setDefaultLandingOverride: (v: "auto" | "dashboard" | "budget") => void;
	setGrouping: (g: SankeyGrouping) => void;
	setPreset: (preset: DatePreset) => void;
	setCustomDates: (startDate: string, endDate: string) => void;
	toggleIncludeExclude: (
		field:
			| "accounts"
			| "categoryGroups"
			| "payees"
			| "tags"
			| "members"
			| "flexBuckets"
			| "goals",
		value: string,
		kind: "include" | "exclude",
	) => void;
	setTagMatchMode: (mode: "ANY" | "ALL") => void;
	toggleSpendFromGoal: () => void;
	clearAllFilters: () => void;
	selectSavedReport: (id: string) => void;
	saveCurrentReport: (name: string) => void;
	deleteSavedReport: (id: string) => void;
	setDrillDown: (sel: DrillDownSelection | null) => void;
	reorderWidgets: (
		activeId: DashboardWidgetId,
		overId: DashboardWidgetId,
	) => void;
	toggleWidgetVisibility: (id: DashboardWidgetId) => void;
	resetWidgetsToModeDefaults: () => void;
	markTransactionReviewed: (txId: string) => void;
	notify: (msg: string) => void;
	resetAll: () => void;
}

export function useCashFlowPrototypeState(
	initialSurface: PrototypeSurface = "reports",
) {
	const [mode, setModeRaw] = useState<BudgetMode>("forecast");
	const [role, setRole] = useState<BudgetRole>("owner");
	const [surface, setSurface] = useState<PrototypeSurface>(initialSurface);
	const [viewportPreview, setViewportPreview] =
		useState<ViewportPreview>("responsive");
	const [hideAmounts, setHideAmounts] = useState(false);
	const [hasInvestments, setHasInvestments] = useState(true);
	const [defaultLandingOverride, setDefaultLandingOverride] = useState<
		"auto" | "dashboard" | "budget"
	>("auto");
	const [grouping, setGrouping] = useState<SankeyGrouping>("group-to-category");
	const [filters, setFilters] = useState<CashFlowFilters>(() =>
		createDefaultFilters("this-month"),
	);
	const [savedReports, setSavedReports] = useState<SavedReport[]>(
		INITIAL_SAVED_REPORTS,
	);
	const [activeSavedReportId, setActiveSavedReportId] = useState<string | null>(
		"sr-monthly",
	);
	const [drillDown, setDrillDown] = useState<DrillDownSelection | null>(null);
	const [widgetsByMode, setWidgetsByMode] = useState<
		Record<BudgetMode, DashboardWidgetConfig[]>
	>(() => ({
		forecast: createDefaultWidgets("forecast"),
		"zero-based": createDefaultWidgets("zero-based"),
	}));
	const [reviewedTxIds, setReviewedTxIds] = useState<string[]>([]);
	const [toastMessage, setToastMessage] = useState<string | null>(null);

	function notify(msg: string) {
		setToastMessage(msg);
		window.setTimeout(() => {
			setToastMessage((cur) => (cur === msg ? null : cur));
		}, 3000);
	}

	function setMode(next: BudgetMode) {
		setModeRaw(next);
		if (next === "zero-based" && grouping === "flex-bucket") {
			setGrouping("category-group");
		}
		setDrillDown(null);
	}

	const widgets = widgetsByMode[mode];

	const cashFlow = useMemo(
		() => computeCashFlow(PROTO_TRANSACTIONS, filters, grouping, mode),
		[filters, grouping, mode],
	);

	const actions: CashFlowPrototypeActions = {
		setMode,
		setRole,
		setSurface,
		setViewportPreview,
		toggleHideAmounts: () => setHideAmounts((v) => !v),
		toggleHasInvestments: () => setHasInvestments((v) => !v),
		setDefaultLandingOverride,
		setGrouping: (g) => {
			setGrouping(g);
			setActiveSavedReportId(null);
			setDrillDown(null);
		},
		setPreset: (preset) => {
			const dates = presetToDates(preset);
			setFilters((f) => ({ ...f, preset, ...dates }));
			setActiveSavedReportId(null);
			setDrillDown(null);
		},
		setCustomDates: (startDate, endDate) => {
			setFilters((f) => ({ ...f, preset: "custom", startDate, endDate }));
			setActiveSavedReportId(null);
		},
		toggleIncludeExclude: (field, value, kind) => {
			setFilters((prev) => {
				const bucket = prev[field] as IncludeExclude<string>;
				const opposite = kind === "include" ? "exclude" : "include";
				const hasInKind = bucket[kind].includes(value);
				const nextKind = hasInKind
					? bucket[kind].filter((item) => item !== value)
					: [...bucket[kind], value];
				const nextOpposite = bucket[opposite].filter((item) => item !== value);
				return {
					...prev,
					[field]: {
						...bucket,
						[kind]: nextKind,
						[opposite]: nextOpposite,
					},
				};
			});
			setActiveSavedReportId(null);
		},
		setTagMatchMode: (tagMatchMode) => {
			setFilters((f) => ({ ...f, tagMatchMode }));
			setActiveSavedReportId(null);
		},
		toggleSpendFromGoal: () => {
			setFilters((f) => ({
				...f,
				includeSpendFromGoal: !f.includeSpendFromGoal,
			}));
			setActiveSavedReportId(null);
		},
		clearAllFilters: () => {
			setFilters((f) => ({
				...createDefaultFilters(f.preset),
				startDate: f.startDate,
				endDate: f.endDate,
			}));
			setActiveSavedReportId(null);
		},
		selectSavedReport: (id) => {
			const found = savedReports.find((r) => r.id === id);
			if (!found) return;
			setActiveSavedReportId(found.id);
			setFilters(found.filters);
			if (found.grouping === "flex-bucket" && mode === "zero-based") {
				setGrouping("category-group");
			} else {
				setGrouping(found.grouping);
			}
			setDrillDown(null);
			notify(`Loaded saved report "${found.name}"`);
		},
		saveCurrentReport: (name) => {
			if (role === "viewer") {
				notify(
					"Viewers can explore temporarily but cannot save Budget-scoped reports.",
				);
				return;
			}
			const trimmed = name.trim();
			if (!trimmed) return;
			const id = `sr-custom-${Date.now()}`;
			const next: SavedReport = {
				id,
				name: trimmed,
				description: `Custom ${grouping} view (${filters.startDate} → ${filters.endDate})`,
				grouping,
				filters: structuredClone(filters),
				updatedBy: "You",
			};
			setSavedReports((prev) => [next, ...prev]);
			setActiveSavedReportId(id);
			notify(`Saved "${trimmed}" to Budget Saved Reports`);
		},
		deleteSavedReport: (id) => {
			if (role === "viewer") return;
			setSavedReports((prev) => prev.filter((r) => r.id !== id));
			if (activeSavedReportId === id) setActiveSavedReportId(null);
			notify("Deleted Saved Report");
		},
		setDrillDown,
		reorderWidgets: (activeId, overId) => {
			if (activeId === overId) return;
			setWidgetsByMode((prev) => {
				const list = [...prev[mode]];
				const oldIdx = list.findIndex((w) => w.id === activeId);
				const newIdx = list.findIndex((w) => w.id === overId);
				if (oldIdx === -1 || newIdx === -1) return prev;
				const [moved] = list.splice(oldIdx, 1);
				if (!moved) return prev;
				list.splice(newIdx, 0, moved);
				return { ...prev, [mode]: list };
			});
		},
		toggleWidgetVisibility: (id) => {
			setWidgetsByMode((prev) => ({
				...prev,
				[mode]: prev[mode].map((w) =>
					w.id === id ? { ...w, visible: !w.visible } : w,
				),
			}));
		},
		resetWidgetsToModeDefaults: () => {
			setWidgetsByMode((prev) => ({
				...prev,
				[mode]: createDefaultWidgets(mode),
			}));
			notify(
				`Reset Dashboard layout to ${mode === "forecast" ? "Forecast" : "Zero-Based"} defaults`,
			);
		},
		markTransactionReviewed: (txId) => {
			if (role === "viewer") return;
			setReviewedTxIds((prev) =>
				prev.includes(txId) ? prev : [...prev, txId],
			);
			notify("Marked transaction Reviewed");
		},
		notify,
		resetAll: () => {
			setModeRaw("forecast");
			setRole("owner");
			setHideAmounts(false);
			setHasInvestments(true);
			setDefaultLandingOverride("auto");
			setGrouping("group-to-category");
			setFilters(createDefaultFilters("this-month"));
			setSavedReports(INITIAL_SAVED_REPORTS);
			setActiveSavedReportId("sr-monthly");
			setDrillDown(null);
			setWidgetsByMode({
				forecast: createDefaultWidgets("forecast"),
				"zero-based": createDefaultWidgets("zero-based"),
			});
			setReviewedTxIds([]);
			notify("Reset prototype state");
		},
	};

	const state: CashFlowPrototypeState = {
		mode,
		role,
		surface,
		viewportPreview,
		hideAmounts,
		hasInvestments,
		defaultLandingOverride,
		grouping,
		filters,
		savedReports,
		activeSavedReportId,
		drillDown,
		widgets,
		reviewedTxIds,
		toastMessage,
	};

	return { state, cashFlow, actions };
}

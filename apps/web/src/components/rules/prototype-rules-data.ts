/**
 * THROWAWAY PROTOTYPE DATA & RULES ENGINE — do not merge to main.
 * Shared in-memory state, realistic household ledger transactions, cascading
 * IF/THEN Transaction Rules evaluator, split-allocation calculator (with 1-cent
 * residual to largest line), validation engine, reconciled-safe retroactive apply,
 * and Quick Rule suggestion builder for /prototype/transaction-rules.
 */
import { useCallback, useMemo, useState } from "react";

// ============================================================================
// Domain Types (aligned with GLOSSARY.md & tickets #28, #30, #32)
// ============================================================================

export type BudgetMode = "forecast" | "zero-based";
export type WorkspaceTab = "rules" | "register";

export interface DemoAccount {
	id: string;
	name: string;
	kind: "checking" | "savings" | "credit" | "loan";
	isBudgetAccount: boolean;
	defaultAttribution: MemberId;
}

export interface DemoCategory {
	id: string;
	name: string;
	group: string;
	kind: "income" | "expense";
}

export interface DemoTag {
	id: string;
	name: string;
	color: "blue" | "emerald" | "amber" | "violet" | "rose" | "slate" | "cyan";
}

export type MemberId = "shared" | "alex" | "sam";
export type ReviewerValue = "anyone" | "alex" | "sam";

export interface DemoMember {
	id: MemberId;
	name: string;
	initials: string;
	role?: "owner" | "editor";
}

export interface DemoGoal {
	id: string;
	name: string;
	type: "save-up" | "pay-down";
}

export interface DemoPayee {
	name: string;
	autoCategoryId: string | null;
	autoCategoryMode: "auto-learn" | "always" | "off";
	habitNote?: string;
}

// ============================================================================
// Rule Conditions (IF)
// ============================================================================

export type ConditionField =
	| "original_statement"
	| "payee"
	| "amount"
	| "account"
	| "category"
	| "memo"
	| "tags"
	| "attribution";

export type TextOperator =
	| "contains"
	| "equals"
	| "starts_with"
	| "not_contains"
	| "not_equals";
export type PayeeOperator = "is" | "is_not" | "contains" | "not_contains";
export type AmountDirection = "outflow" | "inflow" | "any";
export type AmountOperator = "=" | ">" | ">=" | "<" | "<=" | "between";
export type AccountOperator = "is" | "is_not";
export type CategoryOperator = "is" | "is_not" | "is_uncategorized";
export type MemoOperator = "contains" | "not_contains" | "is_empty";
export type TagsOperator = "has_any" | "has_all" | "has_none";
export type AttributionOperator = "is" | "is_not";

export type RuleCondition =
	| {
			id: string;
			field: "original_statement";
			operator: TextOperator;
			value: string;
	  }
	| {
			id: string;
			field: "payee";
			operator: PayeeOperator;
			value: string;
	  }
	| {
			id: string;
			field: "amount";
			direction: AmountDirection;
			operator: AmountOperator;
			/** Positive minor units (cents) */
			valueMinor: number;
			/** Positive minor units (cents) when operator === "between" */
			maxMinor?: number;
	  }
	| {
			id: string;
			field: "account";
			operator: AccountOperator;
			accountIds: string[];
	  }
	| {
			id: string;
			field: "category";
			operator: CategoryOperator;
			categoryIds: string[];
	  }
	| {
			id: string;
			field: "memo";
			operator: MemoOperator;
			value: string;
	  }
	| {
			id: string;
			field: "tags";
			operator: TagsOperator;
			tagIds: string[];
	  }
	| {
			id: string;
			field: "attribution";
			operator: AttributionOperator;
			memberIds: MemberId[];
	  };

// ============================================================================
// Rule Actions (THEN)
// ============================================================================

export type ClassificationMode = "none" | "category" | "split" | "transfer";
export type SplitMode = "percentage" | "fixed" | "fixed_plus_remainder";
export type MemoActionMode = "replace" | "append" | "set_if_empty";

export interface SplitLineDraft {
	id: string;
	kind: "fixed" | "percent";
	/** Positive cents for fixed; 0..100 for percent */
	value: number;
	categoryId: string;
	payeeOverride?: string;
	memo?: string;
	tagIds: string[];
	attribution?: MemberId;
}

export interface RuleActions {
	setPayee?: string;
	classificationMode: ClassificationMode;
	setCategoryId?: string;
	transferAccountId?: string;
	splitMode: SplitMode;
	splits: SplitLineDraft[];
	addTagIds: string[];
	removeTagIds: string[];
	memoMode?: MemoActionMode;
	setMemo?: string;
	hideTransaction?: boolean;
	linkGoalId?: string;
	reviewStatus?: "needs_review" | "reviewed";
	reviewer?: ReviewerValue;
	setAttribution?: MemberId;
}

export interface TransactionRule {
	id: string;
	name: string;
	enabled: boolean;
	stopProcessing: boolean;
	conditions: RuleCondition[];
	actions: RuleActions;
	warning?: string;
}

// ============================================================================
// Transactions & Split Lines
// ============================================================================

export interface TransactionSplit {
	id: string;
	amountMinor: number; // signed minor units matching parent sign
	categoryId: string;
	payeeOverride?: string;
	memo?: string;
	tagIds: string[];
	attribution: MemberId;
}

export interface DemoTransaction {
	id: string;
	date: string;
	accountId: string;
	originalStatement: string;
	payee: string;
	/** Negative = outflow, Positive = inflow (in minor units / cents) */
	amountMinor: number;
	categoryId: string | null;
	transferAccountId: string | null;
	splits: TransactionSplit[] | null;
	memo: string;
	tagIds: string[];
	isHidden: boolean;
	isReconciled: boolean;
	systemType?: "opening" | "adjustment";
	source: "bank_sync" | "csv_import" | "manual" | "scheduled_auto";
	reviewStatus: "needs_review" | "reviewed";
	reviewer: ReviewerValue;
	attribution: MemberId;
	goalId: string | null;
}

// ============================================================================
// Cascade Evaluation & Trace Types
// ============================================================================

export interface FieldChange {
	field:
		| "Payee"
		| "Category"
		| "Split"
		| "Transfer"
		| "Tags"
		| "Memo"
		| "Hidden"
		| "Review"
		| "Attribution"
		| "Goal";
	before: string;
	after: string;
}

export interface RuleStepTrace {
	ruleId: string;
	ruleIndex: number;
	ruleName: string;
	status:
		| "matched"
		| "skipped_condition"
		| "halted_by_prior"
		| "disabled"
		| "protected_system";
	haltedByRuleName?: string;
	changes: FieldChange[];
	splitGuarded?: boolean;
	stoppedAfter: boolean;
}

export interface EvaluatedTransaction {
	before: DemoTransaction;
	after: DemoTransaction;
	steps: RuleStepTrace[];
	matchedRuleIds: string[];
	haltedByRuleId: string | null;
	allChanges: FieldChange[];
	fallbackCategory?: {
		payeeName: string;
		categoryId: string;
		categoryName: string;
		reason: string;
	};
	hasRuleMutations: boolean;
	isReconciled: boolean;
	isProtectedSystem: boolean;
	wasAlreadySplit: boolean;
}

export interface RuleValidationIssue {
	severity: "error" | "warning";
	message: string;
}

export interface QuickRuleDraft {
	sourceTxId: string;
	originalStatement: string;
	editedPayee: string;
	editedCategoryId: string | null;
	editedTagIds: string[];
	editedMemo: string;
	matchOn: "statement_contains" | "payee_is";
	matchValue: string;
	applyPayee: boolean;
	applyCategory: boolean;
	applyTags: boolean;
	applyMemo: boolean;
	stopProcessing: boolean;
}

export interface ApplyToastInfo {
	id: string;
	scopeLabel: string;
	updatedCount: number;
	skippedReconciledCount: number;
	skippedProtectedCount: number;
	includedReconciled: boolean;
}

// ============================================================================
// Reference Catalogs
// ============================================================================

export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
	{
		id: "acc-checking",
		name: "Joint Checking",
		kind: "checking",
		isBudgetAccount: true,
		defaultAttribution: "shared",
	},
	{
		id: "acc-sapphire",
		name: "Chase Sapphire Reserve",
		kind: "credit",
		isBudgetAccount: true,
		defaultAttribution: "shared",
	},
	{
		id: "acc-amex",
		name: "Amex Gold",
		kind: "credit",
		isBudgetAccount: true,
		defaultAttribution: "alex",
	},
	{
		id: "acc-hysa",
		name: "High-Yield Savings",
		kind: "savings",
		isBudgetAccount: true,
		defaultAttribution: "shared",
	},
	{
		id: "acc-auto-loan",
		name: "Auto Loan",
		kind: "loan",
		isBudgetAccount: false,
		defaultAttribution: "shared",
	},
];

export const DEMO_CATEGORIES: readonly DemoCategory[] = [
	{ id: "cat-salary", name: "Salary & Wages", group: "Income", kind: "income" },
	{
		id: "cat-reimburse",
		name: "Reimbursements",
		group: "Income",
		kind: "income",
	},
	{
		id: "cat-groceries",
		name: "Groceries",
		group: "Everyday",
		kind: "expense",
	},
	{
		id: "cat-dining",
		name: "Dining Out",
		group: "Everyday",
		kind: "expense",
	},
	{
		id: "cat-coffee",
		name: "Coffee & Cafes",
		group: "Everyday",
		kind: "expense",
	},
	{
		id: "cat-household",
		name: "Household Supplies",
		group: "Everyday",
		kind: "expense",
	},
	{
		id: "cat-subscriptions",
		name: "Subscriptions",
		group: "Bills & Utilities",
		kind: "expense",
	},
	{
		id: "cat-internet",
		name: "Internet & Mobile",
		group: "Bills & Utilities",
		kind: "expense",
	},
	{
		id: "cat-utilities",
		name: "Utilities",
		group: "Bills & Utilities",
		kind: "expense",
	},
	{
		id: "cat-shopping",
		name: "Shopping",
		group: "Lifestyle",
		kind: "expense",
	},
	{
		id: "cat-travel",
		name: "Travel",
		group: "Lifestyle",
		kind: "expense",
	},
	{
		id: "cat-fitness",
		name: "Health & Fitness",
		group: "Lifestyle",
		kind: "expense",
	},
];

export const DEMO_TAGS: readonly DemoTag[] = [
	{ id: "tag-online", name: "Online", color: "blue" },
	{ id: "tag-bulk", name: "Bulk", color: "emerald" },
	{ id: "tag-subscription", name: "Subscription", color: "violet" },
	{ id: "tag-reimburse", name: "Reimburse", color: "amber" },
	{ id: "tag-tax", name: "Tax", color: "rose" },
	{ id: "tag-business", name: "Business", color: "cyan" },
	{ id: "tag-followup", name: "Needs Follow-Up", color: "slate" },
];

export const DEMO_MEMBERS: readonly DemoMember[] = [
	{ id: "shared", name: "Shared", initials: "SH" },
	{ id: "alex", name: "Alex", initials: "AL", role: "owner" },
	{ id: "sam", name: "Sam", initials: "SM", role: "editor" },
];

export const DEMO_GOALS: readonly DemoGoal[] = [
	{ id: "goal-emergency", name: "Emergency Fund", type: "save-up" },
	{ id: "goal-japan", name: "Japan Trip 2026", type: "save-up" },
	{ id: "goal-auto", name: "Auto Loan Pay Down", type: "pay-down" },
];

export const DEMO_PAYEES: readonly DemoPayee[] = [
	{
		name: "Amazon",
		autoCategoryId: "cat-shopping",
		autoCategoryMode: "auto-learn",
		habitNote: "2 of 3 recent edits → Shopping",
	},
	{
		name: "Trader Joe's",
		autoCategoryId: "cat-groceries",
		autoCategoryMode: "auto-learn",
		habitNote: "3 of 3 recent edits → Groceries",
	},
	{
		name: "Costco",
		autoCategoryId: "cat-groceries",
		autoCategoryMode: "off",
		habitNote: "Handled by Costco Split Rule",
	},
	{
		name: "Blue Bottle Coffee",
		autoCategoryId: null,
		autoCategoryMode: "auto-learn",
	},
	{
		name: "Target",
		autoCategoryId: "cat-household",
		autoCategoryMode: "auto-learn",
		habitNote: "2 of 3 recent edits → Household Supplies",
	},
	{
		name: "Spotify",
		autoCategoryId: "cat-subscriptions",
		autoCategoryMode: "always",
		habitNote: "Pinned: Always use Subscriptions",
	},
];

// ============================================================================
// Initial Seed Rules & Transactions
// ============================================================================

export function createInitialRules(): TransactionRule[] {
	return [
		{
			id: "rule-amazon-clean",
			name: "Clean Amazon Merchant Names",
			enabled: true,
			stopProcessing: false,
			conditions: [
				{
					id: "c-1",
					field: "original_statement",
					operator: "contains",
					value: "AMZN MKTP",
				},
			],
			actions: {
				setPayee: "Amazon",
				classificationMode: "none",
				splitMode: "percentage",
				splits: [],
				addTagIds: ["tag-online"],
				removeTagIds: [],
			},
		},
		{
			id: "rule-amazon-prime",
			name: "Amazon Prime Membership",
			enabled: true,
			stopProcessing: true,
			conditions: [
				{
					id: "c-2a",
					field: "payee",
					operator: "is",
					value: "Amazon",
				},
				{
					id: "c-2b",
					field: "amount",
					direction: "outflow",
					operator: "=",
					valueMinor: 1499,
				},
			],
			actions: {
				classificationMode: "category",
				setCategoryId: "cat-subscriptions",
				splitMode: "percentage",
				splits: [],
				addTagIds: ["tag-subscription"],
				removeTagIds: [],
				reviewStatus: "reviewed",
			},
		},
		{
			id: "rule-amazon-large",
			name: "Flag Large Amazon Orders for Sam",
			enabled: true,
			stopProcessing: false,
			conditions: [
				{
					id: "c-3a",
					field: "payee",
					operator: "is",
					value: "Amazon",
				},
				{
					id: "c-3b",
					field: "amount",
					direction: "outflow",
					operator: ">",
					valueMinor: 5000,
				},
			],
			actions: {
				classificationMode: "none",
				splitMode: "percentage",
				splits: [],
				addTagIds: ["tag-followup"],
				removeTagIds: [],
				memoMode: "append",
				setMemo: "Verify item breakdown",
				reviewStatus: "needs_review",
				reviewer: "sam",
			},
		},
		{
			id: "rule-costco-split",
			name: "Costco 70/30 Groceries & Household Split",
			enabled: true,
			stopProcessing: true,
			conditions: [
				{
					id: "c-4a",
					field: "original_statement",
					operator: "contains",
					value: "COSTCO WHSE",
				},
				{
					id: "c-4b",
					field: "amount",
					direction: "outflow",
					operator: ">=",
					valueMinor: 4000,
				},
			],
			actions: {
				setPayee: "Costco",
				classificationMode: "split",
				splitMode: "percentage",
				splits: [
					{
						id: "sp-4a",
						kind: "percent",
						value: 70,
						categoryId: "cat-groceries",
						memo: "Bulk food & pantry",
						tagIds: ["tag-bulk"],
						attribution: "shared",
					},
					{
						id: "sp-4b",
						kind: "percent",
						value: 30,
						categoryId: "cat-household",
						memo: "Paper & cleaning supplies",
						tagIds: ["tag-bulk"],
						attribution: "shared",
					},
				],
				addTagIds: ["tag-bulk"],
				removeTagIds: [],
			},
		},
		{
			id: "rule-target-hybrid",
			name: "Target Runs: Fixed Essentials + Remainder Split",
			enabled: true,
			stopProcessing: false,
			conditions: [
				{
					id: "c-5a",
					field: "original_statement",
					operator: "starts_with",
					value: "TARGET",
				},
				{
					id: "c-5b",
					field: "amount",
					direction: "outflow",
					operator: ">",
					valueMinor: 6000,
				},
			],
			actions: {
				setPayee: "Target",
				classificationMode: "split",
				splitMode: "fixed_plus_remainder",
				splits: [
					{
						id: "sp-5a",
						kind: "fixed",
						value: 2500,
						categoryId: "cat-household",
						memo: "Baseline essentials",
						tagIds: [],
						attribution: "shared",
					},
					{
						id: "sp-5b",
						kind: "percent",
						value: 60,
						categoryId: "cat-groceries",
						memo: "Pantry & snacks",
						tagIds: [],
						attribution: "shared",
					},
					{
						id: "sp-5c",
						kind: "percent",
						value: 40,
						categoryId: "cat-shopping",
						memo: "Personal items",
						tagIds: [],
						attribution: "alex",
					},
				],
				addTagIds: [],
				removeTagIds: [],
			},
		},
		{
			id: "rule-chase-autopay",
			name: "Chase Sapphire Autopay → Transfer",
			enabled: true,
			stopProcessing: true,
			conditions: [
				{
					id: "c-6a",
					field: "original_statement",
					operator: "contains",
					value: "CHASE CREDIT CRD AUTOPAY",
				},
				{
					id: "c-6b",
					field: "account",
					operator: "is",
					accountIds: ["acc-checking"],
				},
			],
			actions: {
				classificationMode: "transfer",
				transferAccountId: "acc-sapphire",
				splitMode: "percentage",
				splits: [],
				addTagIds: [],
				removeTagIds: [],
				reviewStatus: "reviewed",
			},
		},
		{
			id: "rule-venmo-reimburse",
			name: "Hide Shared Dinner Venmo Reimbursements",
			enabled: true,
			stopProcessing: false,
			conditions: [
				{
					id: "c-7a",
					field: "original_statement",
					operator: "starts_with",
					value: "VENMO",
				},
				{
					id: "c-7b",
					field: "memo",
					operator: "contains",
					value: "split dinner",
				},
			],
			actions: {
				setPayee: "Venmo Reimbursement",
				classificationMode: "none",
				splitMode: "percentage",
				splits: [],
				addTagIds: ["tag-reimburse"],
				removeTagIds: [],
				hideTransaction: true,
				setAttribution: "shared",
			},
		},
		{
			id: "rule-legacy-fresh-start",
			name: "Old Peloton Subscription (Fresh Start Check)",
			enabled: false,
			stopProcessing: false,
			warning:
				"Disabled after Fresh Start: target category 'Peloton Legacy' no longer exists. Pick a replacement category to re-enable.",
			conditions: [
				{
					id: "c-8a",
					field: "original_statement",
					operator: "contains",
					value: "PELOTON",
				},
			],
			actions: {
				setPayee: "Peloton",
				classificationMode: "category",
				setCategoryId: "cat-missing-peloton",
				splitMode: "percentage",
				splits: [],
				addTagIds: ["tag-subscription"],
				removeTagIds: [],
			},
		},
	];
}

export function createInitialTransactions(): DemoTransaction[] {
	return [
		{
			id: "tx-1",
			date: "2026-12-03",
			accountId: "acc-sapphire",
			originalStatement: "AMZN MKTP US*2R4K9",
			payee: "AMZN MKTP US*2R4K9",
			amountMinor: -1499,
			categoryId: null,
			transferAccountId: null,
			splits: null,
			memo: "Monthly billing",
			tagIds: [],
			isHidden: false,
			isReconciled: false,
			source: "bank_sync",
			reviewStatus: "needs_review",
			reviewer: "anyone",
			attribution: "shared",
			goalId: null,
		},
		{
			id: "tx-2",
			date: "2026-12-02",
			accountId: "acc-sapphire",
			originalStatement: "AMZN MKTP US*8K1M2",
			payee: "AMZN MKTP US*8K1M2",
			amountMinor: -12483,
			categoryId: null,
			transferAccountId: null,
			splits: null,
			memo: "Order #114-9283",
			tagIds: [],
			isHidden: false,
			isReconciled: false,
			source: "bank_sync",
			reviewStatus: "needs_review",
			reviewer: "anyone",
			attribution: "shared",
			goalId: null,
		},
		{
			id: "tx-3",
			date: "2026-11-18",
			accountId: "acc-sapphire",
			originalStatement: "AMZN MKTP US*9P0Q1",
			payee: "AMZN MKTP US*9P0Q1",
			amountMinor: -3250,
			categoryId: "cat-shopping",
			transferAccountId: null,
			splits: null,
			memo: "USB-C cables",
			tagIds: [],
			isHidden: false,
			isReconciled: true,
			source: "bank_sync",
			reviewStatus: "reviewed",
			reviewer: "anyone",
			attribution: "alex",
			goalId: null,
		},
		{
			id: "tx-4",
			date: "2026-12-01",
			accountId: "acc-sapphire",
			originalStatement: "COSTCO WHSE #0471",
			payee: "COSTCO WHSE #0471",
			amountMinor: -14233,
			categoryId: null,
			transferAccountId: null,
			splits: null,
			memo: "",
			tagIds: [],
			isHidden: false,
			isReconciled: false,
			source: "bank_sync",
			reviewStatus: "needs_review",
			reviewer: "anyone",
			attribution: "shared",
			goalId: null,
		},
		{
			id: "tx-5",
			date: "2026-11-24",
			accountId: "acc-sapphire",
			originalStatement: "COSTCO WHSE #0471",
			payee: "Costco",
			amountMinor: -8800,
			categoryId: null,
			transferAccountId: null,
			splits: [
				{
					id: "exs-1",
					amountMinor: -5800,
					categoryId: "cat-groceries",
					memo: "Custom manual split",
					tagIds: [],
					attribution: "shared",
				},
				{
					id: "exs-2",
					amountMinor: -3000,
					categoryId: "cat-travel",
					memo: "Road trip snacks",
					tagIds: [],
					attribution: "shared",
				},
			],
			memo: "Manually split at register",
			tagIds: [],
			isHidden: false,
			isReconciled: false,
			source: "bank_sync",
			reviewStatus: "reviewed",
			reviewer: "anyone",
			attribution: "shared",
			goalId: null,
		},
		{
			id: "tx-6",
			date: "2026-12-01",
			accountId: "acc-amex",
			originalStatement: "TARGET 00018294",
			payee: "TARGET 00018294",
			amountMinor: -11500,
			categoryId: null,
			transferAccountId: null,
			splits: null,
			memo: "Weekend pickup",
			tagIds: [],
			isHidden: false,
			isReconciled: false,
			source: "bank_sync",
			reviewStatus: "needs_review",
			reviewer: "alex",
			attribution: "alex",
			goalId: null,
		},
		{
			id: "tx-7",
			date: "2026-11-30",
			accountId: "acc-checking",
			originalStatement: "CHASE CREDIT CRD AUTOPAY 9042",
			payee: "CHASE CREDIT CRD AUTOPAY 9042",
			amountMinor: -148000,
			categoryId: null,
			transferAccountId: null,
			splits: null,
			memo: "Monthly statement autopay",
			tagIds: [],
			isHidden: false,
			isReconciled: false,
			source: "bank_sync",
			reviewStatus: "needs_review",
			reviewer: "anyone",
			attribution: "shared",
			goalId: null,
		},
		{
			id: "tx-8",
			date: "2026-11-29",
			accountId: "acc-checking",
			originalStatement: "VENMO PAYMENT *SAM",
			payee: "VENMO PAYMENT *SAM",
			amountMinor: 4200,
			categoryId: "cat-dining",
			transferAccountId: null,
			splits: null,
			memo: "split dinner friday Thai",
			tagIds: [],
			isHidden: false,
			isReconciled: false,
			source: "bank_sync",
			reviewStatus: "needs_review",
			reviewer: "anyone",
			attribution: "shared",
			goalId: null,
		},
		{
			id: "tx-9",
			date: "2026-12-02",
			accountId: "acc-amex",
			originalStatement: "SQ *BLUE BOTTLE #88",
			payee: "SQ *BLUE BOTTLE #88",
			amountMinor: -745,
			categoryId: null,
			transferAccountId: null,
			splits: null,
			memo: "Oat latte",
			tagIds: [],
			isHidden: false,
			isReconciled: false,
			source: "bank_sync",
			reviewStatus: "needs_review",
			reviewer: "alex",
			attribution: "alex",
			goalId: null,
		},
		{
			id: "tx-10",
			date: "2026-11-28",
			accountId: "acc-amex",
			originalStatement: "SQ *BLUE BOTTLE #14",
			payee: "SQ *BLUE BOTTLE #14",
			amountMinor: -690,
			categoryId: null,
			transferAccountId: null,
			splits: null,
			memo: "",
			tagIds: [],
			isHidden: false,
			isReconciled: false,
			source: "csv_import",
			reviewStatus: "needs_review",
			reviewer: "alex",
			attribution: "alex",
			goalId: null,
		},
		{
			id: "tx-11",
			date: "2026-11-12",
			accountId: "acc-amex",
			originalStatement: "SQ *BLUE BOTTLE #88",
			payee: "SQ *BLUE BOTTLE #88",
			amountMinor: -825,
			categoryId: "cat-coffee",
			transferAccountId: null,
			splits: null,
			memo: "Beans",
			tagIds: [],
			isHidden: false,
			isReconciled: true,
			source: "bank_sync",
			reviewStatus: "reviewed",
			reviewer: "anyone",
			attribution: "alex",
			goalId: null,
		},
		{
			id: "tx-12",
			date: "2026-12-01",
			accountId: "acc-sapphire",
			originalStatement: "TRADER JOE'S #112",
			payee: "Trader Joe's",
			amountMinor: -6420,
			categoryId: null,
			transferAccountId: null,
			splits: null,
			memo: "Weekly produce",
			tagIds: [],
			isHidden: false,
			isReconciled: false,
			source: "bank_sync",
			reviewStatus: "needs_review",
			reviewer: "anyone",
			attribution: "shared",
			goalId: null,
		},
		{
			id: "tx-13",
			date: "2026-12-01",
			accountId: "acc-sapphire",
			originalStatement: "SPOTIFY USA",
			payee: "Spotify",
			amountMinor: -1199,
			categoryId: "cat-subscriptions",
			transferAccountId: null,
			splits: null,
			memo: "Auto-posted scheduled bill",
			tagIds: ["tag-subscription"],
			isHidden: false,
			isReconciled: false,
			source: "scheduled_auto",
			reviewStatus: "needs_review",
			reviewer: "anyone",
			attribution: "shared",
			goalId: null,
		},
		{
			id: "tx-14",
			date: "2026-11-01",
			accountId: "acc-checking",
			originalStatement: "STARTING BALANCE",
			payee: "Starting Balance",
			amountMinor: 850000,
			categoryId: null,
			transferAccountId: null,
			splits: null,
			memo: "Initial account opening",
			tagIds: [],
			isHidden: false,
			isReconciled: true,
			systemType: "opening",
			source: "manual",
			reviewStatus: "reviewed",
			reviewer: "anyone",
			attribution: "shared",
			goalId: null,
		},
	];
}

// ============================================================================
// Lookup Helpers
// ============================================================================

export function getAccountName(id: string | null | undefined): string {
	if (!id) return "—";
	return DEMO_ACCOUNTS.find((a) => a.id === id)?.name ?? id;
}

export function getCategoryName(id: string | null | undefined): string {
	if (!id) return "Uncategorized";
	const found = DEMO_CATEGORIES.find((c) => c.id === id);
	if (found) return found.name;
	if (id === "cat-missing-peloton") return "Peloton Legacy (missing)";
	return id;
}

export function getTag(id: string): DemoTag | undefined {
	return DEMO_TAGS.find((t) => t.id === id);
}

export function getMemberName(id: MemberId | ReviewerValue): string {
	if (id === "anyone") return "Anyone";
	return DEMO_MEMBERS.find((m) => m.id === id)?.name ?? id;
}

export function getGoalName(id: string | null | undefined): string {
	if (!id) return "—";
	return DEMO_GOALS.find((g) => g.id === id)?.name ?? id;
}

export function formatMoney(
	minor: number,
	hidden = false,
	opts?: { signed?: boolean },
): string {
	if (hidden) return "••••";
	const abs = Math.abs(minor) / 100;
	const formatted = abs.toLocaleString("en-US", {
		style: "currency",
		currency: "USD",
		minimumFractionDigits: 2,
		maximumFractionDigits: 2,
	});
	if (minor < 0) return `-${formatted}`;
	if (minor > 0 && opts?.signed) return `+${formatted}`;
	return formatted;
}

// ============================================================================
// Split Allocation Calculator (exact 1-minor-unit residual to largest line)
// ============================================================================

export interface ComputedSplitResult {
	ok: boolean;
	error?: string;
	lines: TransactionSplit[];
	residualMinor: number;
	residualTargetIndex: number | null;
}

export function computeSplitAllocations(
	parentAmountMinor: number,
	splitMode: SplitMode,
	drafts: SplitLineDraft[],
	defaultAttribution: MemberId,
): ComputedSplitResult {
	if (drafts.length < 2) {
		return {
			ok: false,
			error: "Add at least 2 split lines.",
			lines: [],
			residualMinor: 0,
			residualTargetIndex: null,
		};
	}

	const sign = parentAmountMinor < 0 ? -1 : 1;
	const absTotal = Math.abs(parentAmountMinor);

	if (splitMode === "fixed") {
		const fixedSum = drafts.reduce((sum, d) => sum + Math.round(d.value), 0);
		if (fixedSum !== absTotal) {
			return {
				ok: false,
				error: `Fixed splits sum to ${formatMoney(fixedSum)} vs transaction ${formatMoney(absTotal)}.`,
				lines: [],
				residualMinor: absTotal - fixedSum,
				residualTargetIndex: null,
			};
		}
		return {
			ok: true,
			lines: drafts.map((d, idx) => ({
				id: `sp-${idx}-${d.id}`,
				amountMinor: sign * Math.round(d.value),
				categoryId: d.categoryId,
				payeeOverride: d.payeeOverride,
				memo: d.memo,
				tagIds: [...d.tagIds],
				attribution: d.attribution ?? defaultAttribution,
			})),
			residualMinor: 0,
			residualTargetIndex: null,
		};
	}

	if (splitMode === "percentage") {
		const pctSum = drafts.reduce((sum, d) => sum + d.value, 0);
		if (Math.abs(pctSum - 100) > 0.001) {
			return {
				ok: false,
				error: `Percentages sum to ${pctSum.toFixed(1)}% (must equal 100%).`,
				lines: [],
				residualMinor: 0,
				residualTargetIndex: null,
			};
		}

		const rawAmounts = drafts.map((d) =>
			Math.floor((absTotal * d.value) / 100),
		);
		const allocated = rawAmounts.reduce((a, b) => a + b, 0);
		const residual = absTotal - allocated;

		let largestIdx = 0;
		for (let i = 1; i < drafts.length; i++) {
			if (drafts[i].value > drafts[largestIdx].value) largestIdx = i;
		}
		if (residual !== 0) {
			rawAmounts[largestIdx] += residual;
		}

		return {
			ok: true,
			lines: drafts.map((d, idx) => ({
				id: `sp-${idx}-${d.id}`,
				amountMinor: sign * rawAmounts[idx],
				categoryId: d.categoryId,
				payeeOverride: d.payeeOverride,
				memo: d.memo,
				tagIds: [...d.tagIds],
				attribution: d.attribution ?? defaultAttribution,
			})),
			residualMinor: residual,
			residualTargetIndex: residual !== 0 ? largestIdx : null,
		};
	}

	// fixed_plus_remainder
	const fixedSum = drafts
		.filter((d) => d.kind === "fixed")
		.reduce((sum, d) => sum + Math.round(d.value), 0);
	const remainderDrafts = drafts
		.map((d, idx) => ({ d, idx }))
		.filter((item) => item.d.kind === "percent");
	const pctSum = remainderDrafts.reduce((sum, item) => sum + item.d.value, 0);

	if (remainderDrafts.length === 0) {
		return {
			ok: false,
			error: "Add at least one % of remainder line.",
			lines: [],
			residualMinor: 0,
			residualTargetIndex: null,
		};
	}
	if (Math.abs(pctSum - 100) > 0.001) {
		return {
			ok: false,
			error: `Remainder percentages sum to ${pctSum.toFixed(1)}% (must equal 100%).`,
			lines: [],
			residualMinor: 0,
			residualTargetIndex: null,
		};
	}
	const remainderTotal = absTotal - fixedSum;
	if (remainderTotal <= 0) {
		return {
			ok: false,
			error: `Fixed amount (${formatMoney(fixedSum)}) meets or exceeds transaction amount (${formatMoney(absTotal)}).`,
			lines: [],
			residualMinor: 0,
			residualTargetIndex: null,
		};
	}

	const rawAmounts = drafts.map((d) =>
		d.kind === "fixed"
			? Math.round(d.value)
			: Math.floor((remainderTotal * d.value) / 100),
	);
	const allocated = rawAmounts.reduce((a, b) => a + b, 0);
	const residual = absTotal - allocated;

	let largestRemIdx = remainderDrafts[0].idx;
	for (const item of remainderDrafts) {
		if (item.d.value > drafts[largestRemIdx].value) {
			largestRemIdx = item.idx;
		}
	}
	if (residual !== 0) {
		rawAmounts[largestRemIdx] += residual;
	}

	return {
		ok: true,
		lines: drafts.map((d, idx) => ({
			id: `sp-${idx}-${d.id}`,
			amountMinor: sign * rawAmounts[idx],
			categoryId: d.categoryId,
			payeeOverride: d.payeeOverride,
			memo: d.memo,
			tagIds: [...d.tagIds],
			attribution: d.attribution ?? defaultAttribution,
		})),
		residualMinor: residual,
		residualTargetIndex: residual !== 0 ? largestRemIdx : null,
	};
}

// ============================================================================
// Rule Validation
// ============================================================================

export function validateRule(rule: TransactionRule): RuleValidationIssue[] {
	const issues: RuleValidationIssue[] = [];

	if (rule.conditions.length === 0) {
		issues.push({
			severity: "error",
			message:
				"Add at least one IF condition so this rule doesn't match every transaction.",
		});
	}

	for (const cond of rule.conditions) {
		if (
			(cond.field === "original_statement" || cond.field === "payee") &&
			cond.value.trim() === ""
		) {
			issues.push({
				severity: "error",
				message: `Enter match text for the ${cond.field === "original_statement" ? "Original Statement" : "Payee"} condition.`,
			});
		}
		if (
			cond.field === "amount" &&
			cond.operator === "between" &&
			(cond.maxMinor ?? 0) < cond.valueMinor
		) {
			issues.push({
				severity: "error",
				message: "Amount 'between' max must be greater than or equal to min.",
			});
		}
		if (cond.field === "account" && cond.accountIds.length === 0) {
			issues.push({
				severity: "error",
				message: "Select at least one account in the Account condition.",
			});
		}
		if (
			cond.field === "category" &&
			cond.operator !== "is_uncategorized" &&
			cond.categoryIds.length === 0
		) {
			issues.push({
				severity: "error",
				message: "Select at least one category in the Category condition.",
			});
		}
		if (cond.field === "tags" && cond.tagIds.length === 0) {
			issues.push({
				severity: "error",
				message: "Select at least one tag in the Tags condition.",
			});
		}
	}

	const a = rule.actions;
	const hasAnyAction =
		Boolean(a.setPayee?.trim()) ||
		a.classificationMode !== "none" ||
		a.addTagIds.length > 0 ||
		a.removeTagIds.length > 0 ||
		Boolean(a.memoMode && a.setMemo?.trim()) ||
		Boolean(a.hideTransaction) ||
		Boolean(a.linkGoalId) ||
		Boolean(a.reviewStatus) ||
		Boolean(a.setAttribution);

	if (!hasAnyAction) {
		issues.push({
			severity: "warning",
			message: "Configure at least one THEN action.",
		});
	}

	if (
		a.classificationMode === "category" &&
		a.setCategoryId &&
		!DEMO_CATEGORIES.some((c) => c.id === a.setCategoryId)
	) {
		issues.push({
			severity: "error",
			message: `Target category '${getCategoryName(a.setCategoryId)}' no longer exists.`,
		});
	}

	if (a.classificationMode === "transfer" && !a.transferAccountId) {
		issues.push({
			severity: "error",
			message: "Choose a destination transfer account for Convert to Transfer.",
		});
	}

	if (a.classificationMode === "split") {
		if (a.splits.length < 2) {
			issues.push({
				severity: "error",
				message: "Split Transaction requires at least 2 split lines.",
			});
		}
		const amountConds = rule.conditions.filter((c) => c.field === "amount");
		if (a.splitMode === "fixed") {
			const exactAmount = amountConds.find((c) => c.operator === "=");
			if (!exactAmount) {
				issues.push({
					severity: "error",
					message:
						"Fixed-amount splits require an exact 'Amount =' IF condition so totals match cleanly.",
				});
			} else {
				const sum = a.splits.reduce((acc, s) => acc + Math.round(s.value), 0);
				if (sum !== exactAmount.valueMinor) {
					issues.push({
						severity: "error",
						message: `Fixed split lines sum to ${formatMoney(sum)}, but IF Amount = ${formatMoney(exactAmount.valueMinor)}.`,
					});
				}
			}
		} else if (a.splitMode === "percentage") {
			const pctSum = a.splits.reduce((acc, s) => acc + s.value, 0);
			if (Math.abs(pctSum - 100) > 0.001) {
				issues.push({
					severity: "error",
					message: `Split percentages currently total ${pctSum.toFixed(1)}% — must equal 100%.`,
				});
			}
		} else if (a.splitMode === "fixed_plus_remainder") {
			const fixedLines = a.splits.filter((s) => s.kind === "fixed");
			const remLines = a.splits.filter((s) => s.kind === "percent");
			const fixedSum = fixedLines.reduce(
				(acc, s) => acc + Math.round(s.value),
				0,
			);
			const pctSum = remLines.reduce((acc, s) => acc + s.value, 0);
			if (fixedLines.length === 0 || remLines.length === 0) {
				issues.push({
					severity: "error",
					message:
						"Fixed + % Remainder requires at least one fixed line and at least one % remainder line.",
				});
			}
			if (Math.abs(pctSum - 100) > 0.001) {
				issues.push({
					severity: "error",
					message: `Remainder percentages sum to ${pctSum.toFixed(1)}% — must equal 100%.`,
				});
			}
			const minGuard = amountConds.find(
				(c) =>
					(c.operator === ">" ||
						c.operator === ">=" ||
						c.operator === "between") &&
					c.valueMinor >= fixedSum,
			);
			if (!minGuard) {
				issues.push({
					severity: "warning",
					message: `Add an IF Amount > ${formatMoney(fixedSum)} condition to guarantee a positive remainder.`,
				});
			}
		}
	}

	if (rule.warning) {
		issues.push({
			severity: "warning",
			message: rule.warning,
		});
	}

	return issues;
}

// ============================================================================
// Condition Matching & Cascade Evaluation Engine
// ============================================================================

function matchText(
	haystack: string,
	operator: TextOperator,
	needle: string,
): boolean {
	const a = haystack.toLowerCase();
	const b = needle.trim().toLowerCase();
	if (!b) return false;
	switch (operator) {
		case "contains":
			return a.includes(b);
		case "equals":
			return a === b;
		case "starts_with":
			return a.startsWith(b);
		case "not_contains":
			return !a.includes(b);
		case "not_equals":
			return a !== b;
	}
}

export function matchesCondition(
	tx: DemoTransaction,
	cond: RuleCondition,
): boolean {
	switch (cond.field) {
		case "original_statement":
			return matchText(tx.originalStatement, cond.operator, cond.value);
		case "payee": {
			const val = cond.value.trim().toLowerCase();
			if (!val) return false;
			const p = tx.payee.toLowerCase();
			switch (cond.operator) {
				case "is":
					return p === val;
				case "is_not":
					return p !== val;
				case "contains":
					return p.includes(val);
				case "not_contains":
					return !p.includes(val);
				default:
					return false;
			}
		}
		case "amount": {
			if (cond.direction === "outflow" && tx.amountMinor >= 0) return false;
			if (cond.direction === "inflow" && tx.amountMinor <= 0) return false;
			const abs = Math.abs(tx.amountMinor);
			switch (cond.operator) {
				case "=":
					return abs === cond.valueMinor;
				case ">":
					return abs > cond.valueMinor;
				case ">=":
					return abs >= cond.valueMinor;
				case "<":
					return abs < cond.valueMinor;
				case "<=":
					return abs <= cond.valueMinor;
				case "between":
					return (
						abs >= cond.valueMinor && abs <= (cond.maxMinor ?? cond.valueMinor)
					);
				default:
					return false;
			}
		}
		case "account": {
			const hit = cond.accountIds.includes(tx.accountId);
			return cond.operator === "is" ? hit : !hit;
		}
		case "category": {
			if (cond.operator === "is_uncategorized") {
				return !tx.categoryId && !tx.splits && !tx.transferAccountId;
			}
			const hit = Boolean(
				tx.categoryId && cond.categoryIds.includes(tx.categoryId),
			);
			return cond.operator === "is" ? hit : !hit;
		}
		case "memo": {
			if (cond.operator === "is_empty") return tx.memo.trim() === "";
			const m = tx.memo.toLowerCase();
			const v = cond.value.trim().toLowerCase();
			if (!v) return false;
			return cond.operator === "contains" ? m.includes(v) : !m.includes(v);
		}
		case "tags": {
			if (cond.tagIds.length === 0) return false;
			if (cond.operator === "has_any") {
				return cond.tagIds.some((id) => tx.tagIds.includes(id));
			}
			if (cond.operator === "has_all") {
				return cond.tagIds.every((id) => tx.tagIds.includes(id));
			}
			return cond.tagIds.every((id) => !tx.tagIds.includes(id));
		}
		case "attribution": {
			const hit = cond.memberIds.includes(tx.attribution);
			return cond.operator === "is" ? hit : !hit;
		}
	}
}

function applySingleRule(
	tx: DemoTransaction,
	rule: TransactionRule,
	budgetMode: BudgetMode,
): { next: DemoTransaction; changes: FieldChange[]; splitGuarded: boolean } {
	const next: DemoTransaction = {
		...tx,
		tagIds: [...tx.tagIds],
		splits: tx.splits
			? tx.splits.map((s) => ({ ...s, tagIds: [...s.tagIds] }))
			: null,
	};
	const changes: FieldChange[] = [];
	let splitGuarded = false;
	const a = rule.actions;

	// 1. Set Payee
	if (a.setPayee?.trim() && a.setPayee.trim() !== tx.payee) {
		changes.push({
			field: "Payee",
			before: tx.payee,
			after: a.setPayee.trim(),
		});
		next.payee = a.setPayee.trim();
	}

	// 2. Classification (mutually exclusive: category / split / transfer)
	if (a.classificationMode === "category" && a.setCategoryId) {
		const isBudgetTransfer = Boolean(
			next.transferAccountId &&
				DEMO_ACCOUNTS.find((acc) => acc.id === next.transferAccountId)
					?.isBudgetAccount,
		);
		if (tx.splits && tx.splits.length > 0) {
			splitGuarded = true;
		} else if (!isBudgetTransfer && a.setCategoryId !== tx.categoryId) {
			changes.push({
				field: "Category",
				before: getCategoryName(tx.categoryId),
				after: getCategoryName(a.setCategoryId),
			});
			next.categoryId = a.setCategoryId;
		}
	} else if (a.classificationMode === "transfer" && a.transferAccountId) {
		if (
			a.transferAccountId !== tx.accountId &&
			a.transferAccountId !== tx.transferAccountId
		) {
			changes.push({
				field: "Transfer",
				before: tx.transferAccountId
					? `Transfer → ${getAccountName(tx.transferAccountId)}`
					: getCategoryName(tx.categoryId),
				after: `Transfer ↔ ${getAccountName(a.transferAccountId)}`,
			});
			next.transferAccountId = a.transferAccountId;
			next.categoryId = null;
			next.splits = null;
			next.payee = `Transfer : ${getAccountName(a.transferAccountId)}`;
		}
	} else if (a.classificationMode === "split" && a.splits.length >= 2) {
		if (tx.splits && tx.splits.length > 0) {
			splitGuarded = true;
		} else {
			const splitRes = computeSplitAllocations(
				next.amountMinor,
				a.splitMode,
				a.splits,
				next.attribution,
			);
			if (splitRes.ok) {
				const summary = splitRes.lines
					.map(
						(line) =>
							`${getCategoryName(line.categoryId)} ${formatMoney(Math.abs(line.amountMinor))}`,
					)
					.join(" + ");
				changes.push({
					field: "Split",
					before: getCategoryName(tx.categoryId),
					after: `Split (${splitRes.lines.length}): ${summary}`,
				});
				next.splits = splitRes.lines;
				next.categoryId = null;
				next.transferAccountId = null;
			}
		}
	}

	// 3. Tags (accumulate across cascading rules)
	const beforeTags = [...next.tagIds];
	for (const tid of a.addTagIds) {
		if (!next.tagIds.includes(tid)) next.tagIds.push(tid);
	}
	if (a.removeTagIds.length > 0) {
		next.tagIds = next.tagIds.filter((tid) => !a.removeTagIds.includes(tid));
	}
	if (
		beforeTags.length !== next.tagIds.length ||
		beforeTags.some((t, i) => t !== next.tagIds[i])
	) {
		const fmt = (ids: string[]) =>
			ids.length === 0
				? "None"
				: ids.map((id) => getTag(id)?.name ?? id).join(", ");
		changes.push({
			field: "Tags",
			before: fmt(beforeTags),
			after: fmt(next.tagIds),
		});
	}

	// 4. Memo
	if (a.memoMode && a.setMemo?.trim()) {
		let nextMemo = next.memo;
		const text = a.setMemo.trim();
		if (a.memoMode === "replace") {
			nextMemo = text;
		} else if (a.memoMode === "append") {
			if (!next.memo.toLowerCase().includes(text.toLowerCase())) {
				nextMemo = next.memo ? `${next.memo} · ${text}` : text;
			}
		} else if (a.memoMode === "set_if_empty") {
			if (!next.memo.trim()) nextMemo = text;
		}
		if (nextMemo !== next.memo) {
			changes.push({
				field: "Memo",
				before: next.memo || "(empty)",
				after: nextMemo,
			});
			next.memo = nextMemo;
		}
	}

	// 5. Hide Transaction
	if (a.hideTransaction && !next.isHidden) {
		changes.push({
			field: "Hidden",
			before: "Visible",
			after:
				budgetMode === "forecast"
					? "Hidden (budget & reports)"
					: "Hidden (reports only)",
		});
		next.isHidden = true;
	}

	// 6. Link to Goal (Forecast Mode only)
	if (
		budgetMode === "forecast" &&
		a.linkGoalId &&
		a.linkGoalId !== next.goalId
	) {
		changes.push({
			field: "Goal",
			before: getGoalName(next.goalId),
			after: getGoalName(a.linkGoalId),
		});
		next.goalId = a.linkGoalId;
	}

	// 7. Review Status & Reviewer
	if (a.reviewStatus) {
		const nextReviewer =
			a.reviewStatus === "needs_review" ? (a.reviewer ?? "anyone") : "anyone";
		if (
			a.reviewStatus !== next.reviewStatus ||
			(a.reviewStatus === "needs_review" && nextReviewer !== next.reviewer)
		) {
			const fmtReview = (
				st: "needs_review" | "reviewed",
				rev: ReviewerValue,
			) =>
				st === "reviewed" ? "Reviewed" : `Needs Review (${getMemberName(rev)})`;
			changes.push({
				field: "Review",
				before: fmtReview(next.reviewStatus, next.reviewer),
				after: fmtReview(a.reviewStatus, nextReviewer),
			});
			next.reviewStatus = a.reviewStatus;
			next.reviewer = nextReviewer;
		}
	}

	// 8. Member Attribution
	if (a.setAttribution && a.setAttribution !== next.attribution) {
		changes.push({
			field: "Attribution",
			before: getMemberName(next.attribution),
			after: getMemberName(a.setAttribution),
		});
		next.attribution = a.setAttribution;
	}

	return { next, changes, splitGuarded };
}

export function evaluateTransactionCascade(
	tx: DemoTransaction,
	rules: TransactionRule[],
	budgetMode: BudgetMode,
): EvaluatedTransaction {
	const isProtectedSystem = Boolean(tx.systemType);
	const wasAlreadySplit = Boolean(tx.splits && tx.splits.length > 0);
	let current: DemoTransaction = {
		...tx,
		tagIds: [...tx.tagIds],
		splits: tx.splits
			? tx.splits.map((s) => ({ ...s, tagIds: [...s.tagIds] }))
			: null,
	};

	const steps: RuleStepTrace[] = [];
	const matchedRuleIds: string[] = [];
	const allChanges: FieldChange[] = [];
	let haltedByRuleId: string | null = null;
	let haltedByRuleName: string | undefined;

	rules.forEach((rule, index) => {
		if (isProtectedSystem) {
			steps.push({
				ruleId: rule.id,
				ruleIndex: index,
				ruleName: rule.name,
				status: "protected_system",
				changes: [],
				stoppedAfter: false,
			});
			return;
		}

		if (!rule.enabled) {
			steps.push({
				ruleId: rule.id,
				ruleIndex: index,
				ruleName: rule.name,
				status: "disabled",
				changes: [],
				stoppedAfter: false,
			});
			return;
		}

		if (haltedByRuleId) {
			steps.push({
				ruleId: rule.id,
				ruleIndex: index,
				ruleName: rule.name,
				status: "halted_by_prior",
				haltedByRuleName,
				changes: [],
				stoppedAfter: false,
			});
			return;
		}

		const condsValid = rule.conditions.length > 0;
		const matched =
			condsValid && rule.conditions.every((c) => matchesCondition(current, c));

		if (!matched) {
			steps.push({
				ruleId: rule.id,
				ruleIndex: index,
				ruleName: rule.name,
				status: "skipped_condition",
				changes: [],
				stoppedAfter: false,
			});
			return;
		}

		const { next, changes, splitGuarded } = applySingleRule(
			current,
			rule,
			budgetMode,
		);
		current = next;
		matchedRuleIds.push(rule.id);
		allChanges.push(...changes);

		const stoppedAfter = rule.stopProcessing;
		if (stoppedAfter) {
			haltedByRuleId = rule.id;
			haltedByRuleName = rule.name;
		}

		steps.push({
			ruleId: rule.id,
			ruleIndex: index,
			ruleName: rule.name,
			status: "matched",
			changes,
			splitGuarded,
			stoppedAfter,
		});
	});

	// Lowest-priority Payee autoCategoryId fallback (only when no category/split/transfer set)
	let fallbackCategory: EvaluatedTransaction["fallbackCategory"];
	if (
		!isProtectedSystem &&
		!current.categoryId &&
		!current.splits &&
		!current.transferAccountId
	) {
		const payeeRec = DEMO_PAYEES.find(
			(p) => p.name.toLowerCase() === current.payee.toLowerCase(),
		);
		if (
			payeeRec &&
			payeeRec.autoCategoryMode !== "off" &&
			payeeRec.autoCategoryId
		) {
			fallbackCategory = {
				payeeName: payeeRec.name,
				categoryId: payeeRec.autoCategoryId,
				categoryName: getCategoryName(payeeRec.autoCategoryId),
				reason:
					payeeRec.habitNote ??
					(payeeRec.autoCategoryMode === "always"
						? "Pinned payee default"
						: "2-of-3 habit learning"),
			};
			current = { ...current, categoryId: payeeRec.autoCategoryId };
		}
	}

	return {
		before: tx,
		after: current,
		steps,
		matchedRuleIds,
		haltedByRuleId,
		allChanges,
		fallbackCategory,
		hasRuleMutations: allChanges.length > 0,
		isReconciled: tx.isReconciled,
		isProtectedSystem,
		wasAlreadySplit,
	};
}

// ============================================================================
// Human-Readable Rule Summarizers (for cards, sentences, and table rows)
// ============================================================================

export function describeCondition(cond: RuleCondition, hidden = false): string {
	switch (cond.field) {
		case "original_statement": {
			const op = cond.operator.replace("_", " ");
			return `Statement ${op} "${cond.value || "…"}"`;
		}
		case "payee": {
			const op = cond.operator.replace("_", " ");
			return `Payee ${op} "${cond.value || "…"}"`;
		}
		case "amount": {
			const dir =
				cond.direction === "any"
					? "Amount"
					: `${cond.direction === "outflow" ? "Outflow" : "Inflow"}`;
			if (cond.operator === "between") {
				return `${dir} ${formatMoney(cond.valueMinor, hidden)}–${formatMoney(cond.maxMinor ?? cond.valueMinor, hidden)}`;
			}
			return `${dir} ${cond.operator} ${formatMoney(cond.valueMinor, hidden)}`;
		}
		case "account": {
			const names = cond.accountIds.map(getAccountName).join(", ");
			return `Account ${cond.operator === "is" ? "is" : "is not"} ${names || "…"}`;
		}
		case "category": {
			if (cond.operator === "is_uncategorized")
				return "Category is Uncategorized";
			const names = cond.categoryIds.map(getCategoryName).join(", ");
			return `Category ${cond.operator === "is" ? "is" : "is not"} ${names || "…"}`;
		}
		case "memo": {
			if (cond.operator === "is_empty") return "Memo is empty";
			return `Memo ${cond.operator.replace("_", " ")} "${cond.value || "…"}"`;
		}
		case "tags": {
			const names = cond.tagIds.map((id) => getTag(id)?.name ?? id).join(", ");
			return `Tags ${cond.operator.replace("_", " ")} [${names || "…"}]`;
		}
		case "attribution": {
			const names = cond.memberIds.map(getMemberName).join(", ");
			return `Attribution ${cond.operator === "is" ? "is" : "is not"} ${names || "…"}`;
		}
	}
}

export function describeActions(
	actions: RuleActions,
	budgetMode: BudgetMode,
	hidden = false,
): string[] {
	const parts: string[] = [];
	if (actions.setPayee?.trim()) {
		parts.push(`Rename → "${actions.setPayee.trim()}"`);
	}
	if (actions.classificationMode === "category" && actions.setCategoryId) {
		parts.push(`Category → ${getCategoryName(actions.setCategoryId)}`);
	} else if (
		actions.classificationMode === "transfer" &&
		actions.transferAccountId
	) {
		parts.push(
			`Convert to Transfer ↔ ${getAccountName(actions.transferAccountId)}`,
		);
	} else if (
		actions.classificationMode === "split" &&
		actions.splits.length > 0
	) {
		const splitText = actions.splits
			.map((s) =>
				s.kind === "fixed"
					? `${formatMoney(s.value, hidden)} ${getCategoryName(s.categoryId)}`
					: `${s.value}% ${getCategoryName(s.categoryId)}`,
			)
			.join(" / ");
		parts.push(`Split (${splitText})`);
	}
	if (actions.addTagIds.length > 0) {
		parts.push(
			`+Tag ${actions.addTagIds.map((id) => getTag(id)?.name ?? id).join(", ")}`,
		);
	}
	if (actions.removeTagIds.length > 0) {
		parts.push(
			`−Tag ${actions.removeTagIds.map((id) => getTag(id)?.name ?? id).join(", ")}`,
		);
	}
	if (actions.memoMode && actions.setMemo?.trim()) {
		const verb =
			actions.memoMode === "append"
				? "Append memo"
				: actions.memoMode === "set_if_empty"
					? "Memo if empty"
					: "Set memo";
		parts.push(`${verb} "${actions.setMemo.trim()}"`);
	}
	if (actions.hideTransaction) {
		parts.push(
			budgetMode === "forecast"
				? "Hide (budget & reports)"
				: "Hide (reports only)",
		);
	}
	if (budgetMode === "forecast" && actions.linkGoalId) {
		parts.push(`Link Goal: ${getGoalName(actions.linkGoalId)}`);
	}
	if (actions.reviewStatus) {
		parts.push(
			actions.reviewStatus === "reviewed"
				? "Mark Reviewed"
				: `Needs Review (${getMemberName(actions.reviewer ?? "anyone")})`,
		);
	}
	if (actions.setAttribution) {
		parts.push(`Attribution → ${getMemberName(actions.setAttribution)}`);
	}
	return parts;
}

// ============================================================================
// Hook: Shared Prototype State across Variants A / B / C
// ============================================================================

export interface RulesPrototypeState {
	budgetMode: BudgetMode;
	workspaceTab: WorkspaceTab;
	hideAmounts: boolean;
	rules: TransactionRule[];
	selectedRuleId: string;
	transactions: DemoTransaction[];
	previousTransactions: DemoTransaction[] | null;
	lastApplyToast: ApplyToastInfo | null;
	quickRuleDraft: QuickRuleDraft | null;
}

export interface RulesPrototypeComputed {
	evaluations: EvaluatedTransaction[];
	evaluationByTxId: Map<string, EvaluatedTransaction>;
	matchesByRuleId: Map<string, EvaluatedTransaction[]>;
	validationByRuleId: Map<string, RuleValidationIssue[]>;
	selectedRule: TransactionRule | null;
}

export interface RulesPrototypeActions {
	setBudgetMode: (mode: BudgetMode) => void;
	setWorkspaceTab: (tab: WorkspaceTab) => void;
	toggleHideAmounts: () => void;
	selectRule: (id: string) => void;
	reorderRules: (activeId: string, overId: string) => void;
	toggleRuleEnabled: (id: string) => void;
	toggleRuleStop: (id: string) => void;
	updateRule: (
		id: string,
		updater: (rule: TransactionRule) => TransactionRule,
	) => void;
	createBlankRule: () => string;
	duplicateRule: (id: string) => string | null;
	deleteRule: (id: string) => void;
	applyRetroactive: (opts: {
		ruleId?: string;
		includeReconciled: boolean;
	}) => void;
	undoLastApply: () => void;
	dismissToast: () => void;
	editRegisterTransaction: (
		txId: string,
		patch: Partial<
			Pick<DemoTransaction, "payee" | "categoryId" | "tagIds" | "memo">
		>,
	) => void;
	updateQuickRuleDraft: (patch: Partial<QuickRuleDraft>) => void;
	dismissQuickRule: () => void;
	saveQuickRule: (opts?: { openInEditor?: boolean }) => string | null;
	resetDemo: () => void;
}

let nextIdSeq = 100;
export function genId(prefix: string): string {
	nextIdSeq += 1;
	return `${prefix}-${nextIdSeq}`;
}

function suggestStatementToken(raw: string): string {
	// Strip trailing store numbers / order hashes like "#88" or "*2R4K9"
	const cleaned = raw
		.replace(/\s*#\d+\b/g, "")
		.replace(/\*[A-Z0-9]+$/i, "")
		.replace(/\s+\d{4,}$/g, "")
		.trim();
	return cleaned || raw;
}

export function useRulesPrototypeState(): {
	state: RulesPrototypeState;
	computed: RulesPrototypeComputed;
	actions: RulesPrototypeActions;
} {
	const [budgetMode, setBudgetMode] = useState<BudgetMode>("forecast");
	const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>("rules");
	const [hideAmounts, setHideAmounts] = useState(false);
	const [rules, setRules] = useState<TransactionRule[]>(createInitialRules);
	const [selectedRuleId, setSelectedRuleId] =
		useState<string>("rule-amazon-clean");
	const [transactions, setTransactions] = useState<DemoTransaction[]>(
		createInitialTransactions,
	);
	const [previousTransactions, setPreviousTransactions] = useState<
		DemoTransaction[] | null
	>(null);
	const [lastApplyToast, setLastApplyToast] = useState<ApplyToastInfo | null>(
		null,
	);
	const [quickRuleDraft, setQuickRuleDraft] = useState<QuickRuleDraft | null>(
		null,
	);

	const computed = useMemo<RulesPrototypeComputed>(() => {
		const evaluations = transactions.map((tx) =>
			evaluateTransactionCascade(tx, rules, budgetMode),
		);
		const evaluationByTxId = new Map<string, EvaluatedTransaction>();
		const matchesByRuleId = new Map<string, EvaluatedTransaction[]>();
		const validationByRuleId = new Map<string, RuleValidationIssue[]>();

		for (const r of rules) {
			matchesByRuleId.set(r.id, []);
			validationByRuleId.set(r.id, validateRule(r));
		}

		for (const ev of evaluations) {
			evaluationByTxId.set(ev.before.id, ev);
			for (const rid of ev.matchedRuleIds) {
				matchesByRuleId.get(rid)?.push(ev);
			}
		}

		const selectedRule =
			rules.find((r) => r.id === selectedRuleId) ?? rules[0] ?? null;

		return {
			evaluations,
			evaluationByTxId,
			matchesByRuleId,
			validationByRuleId,
			selectedRule,
		};
	}, [transactions, rules, budgetMode, selectedRuleId]);

	const reorderRules = useCallback((activeId: string, overId: string) => {
		if (activeId === overId) return;
		setRules((prev) => {
			const oldIdx = prev.findIndex((r) => r.id === activeId);
			const newIdx = prev.findIndex((r) => r.id === overId);
			if (oldIdx < 0 || newIdx < 0) return prev;
			const next = [...prev];
			const [moved] = next.splice(oldIdx, 1);
			next.splice(newIdx, 0, moved);
			return next;
		});
	}, []);

	const toggleRuleEnabled = useCallback((id: string) => {
		setRules((prev) =>
			prev.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)),
		);
	}, []);

	const toggleRuleStop = useCallback((id: string) => {
		setRules((prev) =>
			prev.map((r) =>
				r.id === id ? { ...r, stopProcessing: !r.stopProcessing } : r,
			),
		);
	}, []);

	const updateRule = useCallback(
		(id: string, updater: (rule: TransactionRule) => TransactionRule) => {
			setRules((prev) => prev.map((r) => (r.id === id ? updater(r) : r)));
		},
		[],
	);

	const createBlankRule = useCallback(() => {
		const id = genId("rule");
		const fresh: TransactionRule = {
			id,
			name: "New Transaction Rule",
			enabled: true,
			stopProcessing: false,
			conditions: [
				{
					id: genId("cond"),
					field: "original_statement",
					operator: "contains",
					value: "",
				},
			],
			actions: {
				classificationMode: "category",
				setCategoryId: "cat-dining",
				splitMode: "percentage",
				splits: [],
				addTagIds: [],
				removeTagIds: [],
			},
		};
		setRules((prev) => [fresh, ...prev]);
		setSelectedRuleId(id);
		return id;
	}, []);

	const duplicateRule = useCallback(
		(id: string) => {
			const target = rules.find((r) => r.id === id);
			if (!target) return null;
			const newId = genId("rule");
			const copy: TransactionRule = {
				...structuredClone(target),
				id: newId,
				name: `${target.name} (Copy)`,
			};
			setRules((prev) => {
				const idx = prev.findIndex((r) => r.id === id);
				const next = [...prev];
				next.splice(idx + 1, 0, copy);
				return next;
			});
			setSelectedRuleId(newId);
			return newId;
		},
		[rules],
	);

	const deleteRule = useCallback((id: string) => {
		setRules((prev) => {
			const next = prev.filter((r) => r.id !== id);
			setSelectedRuleId((curr) => (curr === id ? (next[0]?.id ?? "") : curr));
			return next;
		});
	}, []);

	const applyRetroactive = useCallback(
		({
			ruleId,
			includeReconciled,
		}: {
			ruleId?: string;
			includeReconciled: boolean;
		}) => {
			const scopeRules = ruleId ? rules.filter((r) => r.id === ruleId) : rules;
			const scopeLabel = ruleId
				? (rules.find((r) => r.id === ruleId)?.name ?? "Rule")
				: `All ${rules.filter((r) => r.enabled).length} active rules`;

			let updatedCount = 0;
			let skippedReconciledCount = 0;
			let skippedProtectedCount = 0;

			setPreviousTransactions(structuredClone(transactions));
			const nextTransactions = transactions.map((tx) => {
				if (tx.systemType) {
					skippedProtectedCount += 1;
					return tx;
				}
				const ev = evaluateTransactionCascade(tx, scopeRules, budgetMode);
				if (!ev.hasRuleMutations) return tx;
				if (tx.isReconciled && !includeReconciled) {
					skippedReconciledCount += 1;
					return tx;
				}
				updatedCount += 1;
				return ev.after;
			});

			setTransactions(nextTransactions);
			setLastApplyToast({
				id: genId("toast"),
				scopeLabel,
				updatedCount,
				skippedReconciledCount,
				skippedProtectedCount,
				includedReconciled: includeReconciled,
			});
		},
		[rules, transactions, budgetMode],
	);

	const undoLastApply = useCallback(() => {
		if (!previousTransactions) return;
		setTransactions(previousTransactions);
		setPreviousTransactions(null);
		setLastApplyToast(null);
	}, [previousTransactions]);

	const editRegisterTransaction = useCallback(
		(
			txId: string,
			patch: Partial<
				Pick<DemoTransaction, "payee" | "categoryId" | "tagIds" | "memo">
			>,
		) => {
			const existing = transactions.find((t) => t.id === txId);
			if (!existing) return;

			const updated: DemoTransaction = {
				...existing,
				...patch,
				tagIds: patch.tagIds ? [...patch.tagIds] : existing.tagIds,
			};

			setTransactions((prev) => prev.map((t) => (t.id === txId ? updated : t)));

			// Offer non-intrusive Quick Rule prompt on imported/bank-synced edits or Payee renames
			const payeeChanged =
				patch.payee !== undefined && patch.payee.trim() !== existing.payee;
			const catChanged =
				patch.categoryId !== undefined &&
				patch.categoryId !== existing.categoryId;
			const tagsChanged =
				patch.tagIds !== undefined &&
				JSON.stringify(patch.tagIds) !== JSON.stringify(existing.tagIds);
			const memoChanged =
				patch.memo !== undefined && patch.memo !== existing.memo;

			if (
				(existing.source === "bank_sync" ||
					existing.source === "csv_import" ||
					payeeChanged) &&
				(payeeChanged || catChanged || tagsChanged || memoChanged)
			) {
				setQuickRuleDraft({
					sourceTxId: txId,
					originalStatement: existing.originalStatement,
					editedPayee: updated.payee,
					editedCategoryId: updated.categoryId,
					editedTagIds: [...updated.tagIds],
					editedMemo: updated.memo,
					matchOn: "statement_contains",
					matchValue: suggestStatementToken(existing.originalStatement),
					applyPayee:
						payeeChanged || updated.payee !== existing.originalStatement,
					applyCategory: Boolean(updated.categoryId),
					applyTags: updated.tagIds.length > 0,
					applyMemo: memoChanged && Boolean(updated.memo.trim()),
					stopProcessing: false,
				});
			}
		},
		[transactions],
	);

	const updateQuickRuleDraft = useCallback((patch: Partial<QuickRuleDraft>) => {
		setQuickRuleDraft((prev) => (prev ? { ...prev, ...patch } : null));
	}, []);

	const dismissQuickRule = useCallback(() => {
		setQuickRuleDraft(null);
	}, []);

	const saveQuickRule = useCallback(
		(opts?: { openInEditor?: boolean }) => {
			if (!quickRuleDraft) return null;
			const id = genId("rule");
			const condition: RuleCondition =
				quickRuleDraft.matchOn === "statement_contains"
					? {
							id: genId("cond"),
							field: "original_statement",
							operator: "contains",
							value: quickRuleDraft.matchValue,
						}
					: {
							id: genId("cond"),
							field: "payee",
							operator: "is",
							value: quickRuleDraft.matchValue,
						};

			const newRule: TransactionRule = {
				id,
				name: quickRuleDraft.applyPayee
					? `${quickRuleDraft.editedPayee} (Quick Rule)`
					: `Rule for ${quickRuleDraft.matchValue}`,
				enabled: true,
				stopProcessing: quickRuleDraft.stopProcessing,
				conditions: [condition],
				actions: {
					setPayee: quickRuleDraft.applyPayee
						? quickRuleDraft.editedPayee
						: undefined,
					classificationMode:
						quickRuleDraft.applyCategory && quickRuleDraft.editedCategoryId
							? "category"
							: "none",
					setCategoryId:
						quickRuleDraft.applyCategory && quickRuleDraft.editedCategoryId
							? quickRuleDraft.editedCategoryId
							: undefined,
					splitMode: "percentage",
					splits: [],
					addTagIds: quickRuleDraft.applyTags
						? [...quickRuleDraft.editedTagIds]
						: [],
					removeTagIds: [],
					memoMode: quickRuleDraft.applyMemo ? "replace" : undefined,
					setMemo: quickRuleDraft.applyMemo
						? quickRuleDraft.editedMemo
						: undefined,
				},
			};

			setRules((prev) => [newRule, ...prev]);
			setSelectedRuleId(id);
			setQuickRuleDraft(null);
			if (opts?.openInEditor) {
				setWorkspaceTab("rules");
			}
			return id;
		},
		[quickRuleDraft],
	);

	const resetDemo = useCallback(() => {
		setRules(createInitialRules());
		setTransactions(createInitialTransactions());
		setSelectedRuleId("rule-amazon-clean");
		setPreviousTransactions(null);
		setLastApplyToast(null);
		setQuickRuleDraft(null);
	}, []);

	return {
		state: {
			budgetMode,
			workspaceTab,
			hideAmounts,
			rules,
			selectedRuleId,
			transactions,
			previousTransactions,
			lastApplyToast,
			quickRuleDraft,
		},
		computed,
		actions: {
			setBudgetMode,
			setWorkspaceTab,
			toggleHideAmounts: () => setHideAmounts((v) => !v),
			selectRule: setSelectedRuleId,
			reorderRules,
			toggleRuleEnabled,
			toggleRuleStop,
			updateRule,
			createBlankRule,
			duplicateRule,
			deleteRule,
			applyRetroactive,
			undoLastApply,
			dismissToast: () => setLastApplyToast(null),
			editRegisterTransaction,
			updateQuickRuleDraft,
			dismissQuickRule,
			saveQuickRule,
			resetDemo,
		},
	};
}

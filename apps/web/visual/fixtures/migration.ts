/**
 * A Monarch bundle with a Balance History CSV and a Budget CSV, and the preview
 * the server answers.
 */
import type { MigrationPreview } from "@/lib/contracts/migration";

export const MONARCH_TRANSACTION_FILES = [
	"transactions-2025.csv",
	"transactions-2026-q1.csv",
];

export const MONARCH_BALANCE_HISTORY_FILE = "monarch-balances.csv";

export const MONARCH_BUDGET_FILE = "monarch-budget.csv";

function category(group: string, name: string) {
	return {
		ref: `category:${JSON.stringify([`group:${group}`, name.toLowerCase()])}`,
		name,
		flexBucket: "flex" as const,
	};
}

export const MONARCH_PREVIEW: MigrationPreview = {
	source: "monarch",
	canCommit: true,
	errors: [],
	sourceFormat: null,
	warnings: [
		{
			code: "monarch_owner_attribution_shared",
			message:
				"Monarch Owner labels (Alex) will import as Shared under the importing user because a brand-new Migration Import Budget starts with only you.",
		},
		{
			code: "monarch_unpaired_transfers",
			message:
				"1 Transfer / Credit Card Payment row could not be paired within ±3 days and will import as uncategorized.",
		},
	],
	budget: {
		name: "Monarch Money",
		currency: "USD",
		mode: "forecast",
		timezone: "UTC",
		forecastLayout: "category",
	},
	modeSummary:
		"Forecast Mode (Category Layout) (default for Monarch Money). To switch modes later, use Fresh Start.",
	counts: {
		accounts: 3,
		budgetAccounts: 3,
		trackingAccounts: 0,
		investmentAccounts: 0,
		loanAccounts: 0,
		closedAccounts: 0,
		categoryGroups: 3,
		categories: 6,
		payees: 48,
		tags: 2,
		transactions: 1284,
		splits: 0,
		transfers: 1,
		assignedMonths: 0,
		plannedMonths: 15,
		plannedEntries: 84,
		targets: 0,
		targetSnoozes: 0,
		investmentHoldings: 0,
		investmentTransactions: 0,
		scheduledTransactions: 0,
		balanceSnapshots: 36,
		transactionRules: 0,
		focusedViews: 0,
		importMappings: 0,
	},
	accounts: [
		{
			ref: "account-1",
			name: "Everyday Checking",
			type: "checking",
			sourceAccountType: null,
			canOverrideAsCreditCard: false,
			openingAnchor: {
				latestSnapshot: { date: "2026-03-14", balance: 1_264_310 },
				opening: { date: "2025-01-02", amount: 250_000 },
			},
			family: "budget",
			onBudget: true,
			closed: false,
			transactionCount: 912,
			balance: 1_264_310,
			sourceBalance: null,
			matches: true,
		},
		{
			ref: "account-2",
			name: "Sapphire Rewards Card",
			type: "checking",
			sourceAccountType: null,
			canOverrideAsCreditCard: false,
			openingAnchor: {
				latestSnapshot: { date: "2026-03-14", balance: -182_000 },
				opening: null,
			},
			family: "budget",
			onBudget: true,
			closed: false,
			transactionCount: 361,
			balance: -182_000,
			sourceBalance: null,
			matches: true,
		},
		{
			ref: "account-3",
			name: "Emergency Fund",
			type: "checking",
			sourceAccountType: null,
			canOverrideAsCreditCard: false,
			openingAnchor: { latestSnapshot: null, opening: null },
			family: "budget",
			onBudget: true,
			closed: false,
			transactionCount: 11,
			balance: 80_000,
			sourceBalance: null,
			matches: true,
		},
	],
	categoryGroups: [
		{
			ref: "group:income",
			name: "Income",
			kind: "income",
			categories: [category("income", "Paychecks")],
		},
		{
			ref: "group:bills & utilities",
			name: "Bills & Utilities",
			kind: "expense",
			categories: [
				category("bills & utilities", "Rent"),
				category("bills & utilities", "Internet & Cable"),
				category("bills & utilities", "Car Insurance"),
			],
		},
		{
			ref: "group:food & dining",
			name: "Food & Dining",
			kind: "expense",
			categories: [
				category("food & dining", "Groceries"),
				category("food & dining", "Restaurants & Bars"),
			],
		},
	],
	tags: [
		{ name: "Work", color: "red" },
		{ name: "Reimbursable", color: "orange" },
	],
	memberAttribution: [
		{
			sourceOwner: "Alex",
			label: "Alex",
			rowCount: 214,
			mappedTo: "Shared (importing user)",
		},
		{
			sourceOwner: null,
			label: "Unassigned",
			rowCount: 1070,
			mappedTo: "Shared (importing user)",
		},
	],
	transferPairing: {
		paired: [
			{
				fromAccount: "Everyday Checking",
				toAccount: "Sapphire Rewards Card",
				outflowDate: "2026-02-27",
				inflowDate: "2026-03-01",
				amount: 60_000,
				dayDistance: 2,
				categoryLabel: "Credit Card Payment",
			},
		],
		unpaired: [
			{
				account: "Everyday Checking",
				date: "2026-03-05",
				amount: -10_000,
				payee: null,
				categoryLabel: "Transfer",
			},
		],
	},
	flagTagMappings: [],
};

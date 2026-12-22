import type { PendingTransactionDto } from "@/lib/contracts/bank-sync";
import type {
	TagReference,
	TagSummary,
	TransactionDto,
	TransactionSplitDto,
} from "@/lib/contracts/ledger";
import type { ScheduledTransactionDto } from "@/lib/contracts/planning";
import { makeAccount } from "../../src/__tests__/account-fixture";
import {
	makeTransaction,
	registerBudgetId,
} from "../../src/__tests__/components/register/register-harness";

export const checkingId = "acc-checking";

export const accounts = [
	makeAccount({
		id: checkingId,
		budgetId: registerBudgetId,
		name: "Checking",
		clearedBalance: 482_550,
		unclearedBalance: -4_250,
		workingBalance: 478_300,
	}),
	makeAccount({
		id: "acc-savings",
		budgetId: registerBudgetId,
		name: "Savings",
		type: "savings",
		sortOrder: 1,
		clearedBalance: 1_250_000,
		workingBalance: 1_250_000,
	}),
];

export const groups = [
	{
		id: "g-everyday",
		name: "Everyday",
		categories: [
			{ id: "c-coffee", name: "Coffee" },
			{ id: "c-groceries", name: "Groceries" },
			{ id: "c-household", name: "Household" },
		],
	},
];

const travelTag: TagReference = {
	id: "tag-travel",
	name: "Travel",
	color: "blue",
	isArchived: false,
};

export const tags: TagSummary[] = [
	{
		...travelTag,
		budgetId: registerBudgetId,
		sortOrder: 0,
		usageCount: 1,
		usage: { transactions: 1, splits: 0, scheduledTransactions: 0, total: 1 },
	},
];

function splitLine(
	transactionId: string,
	line: number,
	overrides: Partial<TransactionSplitDto> & Pick<TransactionSplitDto, "amount">,
): TransactionSplitDto {
	return {
		id: `${transactionId}-split-${line}`,
		transactionId,
		payeeId: null,
		transferTransactionId: null,
		transferAccountId: null,
		categoryId: null,
		categoryName: null,
		memo: null,
		tags: [],
		...overrides,
	};
}

/** Uncleared, bank-synced, and waiting in the Review Queue. */
export const needsReviewRow = makeTransaction({
	id: "tx-coffee",
	date: "2026-06-12",
	amount: -4_250,
	payeeName: "Blue Bottle Coffee",
	originalStatement: "SQ *BLUE BOTTLE 0412 OAKLAND CA",
	categoryId: "c-coffee",
	categoryName: "Coffee",
	memo: "Team offsite beans",
	reviewStatus: "needs_review",
	matchState: "matched",
	importId: "bank-coffee",
	attachmentCount: 2,
	tags: [travelTag],
});

export const splitRow = makeTransaction({
	id: "tx-market",
	date: "2026-06-11",
	amount: -12_000,
	payeeName: "Whole Foods Market",
	memo: "Weekly shop",
	cleared: true,
	splits: [
		splitLine("tx-market", 1, {
			amount: -7_500,
			categoryId: "c-groceries",
			categoryName: "Groceries",
			memo: "Produce and pantry",
		}),
		splitLine("tx-market", 2, {
			amount: -4_500,
			categoryId: "c-household",
			categoryName: "Household",
			memo: "Cleaning supplies",
		}),
	],
});

/** A split with a transfer line, to show how a child row names it. */
export const transferSplitRow = makeTransaction({
	id: "tx-costco",
	date: "2026-06-08",
	amount: -20_000,
	payeeName: "Costco",
	cleared: true,
	splits: [
		splitLine("tx-costco", 1, {
			amount: -15_000,
			categoryId: "c-groceries",
			categoryName: "Groceries",
		}),
		splitLine("tx-costco", 2, {
			amount: -5_000,
			transferAccountId: "acc-savings",
			transferTransactionId: "tx-costco-savings",
			memo: "Cash back to savings",
		}),
	],
});

/** Reconciled counterpart of a transfer line inside a split in Savings. */
export const reconciledSplitTransferRow = makeTransaction({
	id: "tx-parent-link",
	date: "2026-06-09",
	amount: -30_000,
	payeeName: "Transfer : Savings",
	cleared: true,
	reconciled: true,
	transferTransactionId: "tx-parent",
	splitTransferParent: {
		id: "tx-parent",
		accountId: "acc-savings",
		accountName: "Savings",
		date: "2026-06-09",
		splitId: "tx-parent-split-1",
		splitMemo: null,
		splitPosition: 1,
		splitCount: 2,
	},
});

const autoPaired: TransactionDto = makeTransaction({
	id: "tx-paired-out",
	date: "2026-06-10",
	amount: -25_000,
	payeeName: "Transfer : Savings",
	cleared: true,
	transferTransactionId: "tx-paired-in",
	matchState: "transfer_auto_paired",
});

/** Every status cue the dense ledger can show, newest first. */
export const ledgerRows: TransactionDto[] = [
	needsReviewRow,
	splitRow,
	autoPaired,
	makeTransaction({
		...autoPaired,
		id: "tx-paired-in",
		accountId: "acc-savings",
		accountName: "Savings",
		amount: 25_000,
		payeeName: "Transfer : Checking",
		transferTransactionId: "tx-paired-out",
	}),
	reconciledSplitTransferRow,
	makeTransaction({
		id: "tx-payroll",
		date: "2026-06-05",
		amount: 250_000,
		payeeName: "Acme Payroll",
		memo: "June paycheck, first half, after retirement contributions",
		cleared: true,
	}),
	makeTransaction({
		id: "tx-hardware",
		accountId: "acc-savings",
		accountName: "Savings",
		date: "2026-06-01",
		amount: -1_875,
		payeeName: "Corner Hardware",
		categoryId: "c-household",
		categoryName: "Household",
		reconciled: true,
		cleared: true,
		reviewStatus: "needs_review",
		reviewNote: "Is this the shared drill?",
	}),
];

export const pending: PendingTransactionDto[] = [
	{
		id: "pending-1",
		accountId: checkingId,
		accountName: "Checking",
		date: "2026-06-14",
		amount: -1_899,
		originalStatement: "PENDING AMZN MKTP US",
		payeeName: "Amazon",
		firstSeenAt: "2026-06-14T08:00:00.000Z",
		expiresAt: "2026-06-21T08:00:00.000Z",
	},
];

export const scheduled: ScheduledTransactionDto[] = [
	{
		id: "schedule-rent",
		accountId: checkingId,
		accountName: "Checking",
		transferAccountId: null,
		transferAccountName: null,
		frequency: "monthly",
		intervalDays: null,
		nextDate: "2026-07-01",
		endDate: null,
		anchorDay: 1,
		autoPost: false,
		status: "active",
		amount: -185_000,
		payeeId: "payee-rent",
		payeeName: "Riverside Apartments",
		categoryId: "c-household",
		categoryName: "Household",
		memo: "Rent",
		tags: [],
		splits: [],
	},
];

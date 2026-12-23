import { and, eq, gte, isNotNull, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import {
	category,
	categoryGroup,
	financialAccount,
	transaction,
	transactionSplit,
} from "@/db/schema";
import { listPendingTransactions } from "@/lib/bank-sync/pending-transactions";
import type { CashFlowExcludedCounts } from "@/lib/contracts/cash-flow";
import type { ReportDateRange } from "@/lib/contracts/report-period";
import {
	type EffectiveLedgerLineItem,
	type LedgerReadDb,
	loadBudgetLedgerContext,
	loadOnBudgetVisibleNormalLineItems,
} from "../ledger-line-items";
import { classifyReportLine } from "./classify-report-line";
import type { ReportFilter } from "./report-filter";

/**
 * How many Budget Account entries dated in the range Cash Flow leaves out, and
 * why. An entry counts when the filters match any line of it that is left out.
 */
export function countCashFlowExclusions(
	db: LedgerReadDb,
	budgetId: string,
	{ startDate, endDate }: ReportDateRange,
	filter: ReportFilter,
	now: Date,
): CashFlowExcludedCounts {
	const { mode, categoryById } = loadBudgetLedgerContext(db, budgetId);
	const lines = loadExcludableLines(db, budgetId, {
		startDate,
		endDate,
	}).filter(filter.matchesLine);
	const hiddenLines = lines.filter(({ isHidden }) => isHidden);
	const hiddenIds = new Set(
		hiddenLines.map(({ transactionId }) => transactionId),
	);
	const transfers = new Set<string>();
	const creditCardPayments = new Set<string>();
	for (const {
		isHidden,
		accountType,
		transferTransactionId,
		counterpart,
		...line
	} of lines) {
		if (isHidden) continue;
		if (transferTransactionId === null) {
			creditCardPayments.add(line.transactionId);
			continue;
		}
		if (hiddenIds.has(transferTransactionId)) continue;
		const pair = transferKey(line.transactionId, transferTransactionId);
		const staysOnBudget = counterpart?.onBudget !== false;
		if (
			staysOnBudget &&
			[accountType, counterpart?.type].includes("credit_card")
		) {
			creditCardPayments.add(pair);
		} else if (
			staysOnBudget ||
			classifyReportLine({ ...line, isTransfer: true }, mode, categoryById, {
				includeSpendFromGoal: true,
			}) === "excluded"
		) {
			transfers.add(pair);
		}
	}
	return {
		transfers: transfers.size,
		creditCardPayments: creditCardPayments.size,
		pending: countPending(db, budgetId, { startDate, endDate }, filter, now),
		hidden: countHidden(hiddenLines),
		...countSpendFromGoal(db, budgetId, { startDate, endDate }, filter),
	};
}

type ExcludableLine = ReturnType<typeof loadExcludableLines>[number];

/** The same for both sides of a transfer. */
function transferKey(...sides: [string, string]): string {
	return sides.sort().join();
}

/** Hidden transactions, a transfer's two sides once. */
function countHidden(lines: ExcludableLine[]): number {
	const splitIds = new Set(
		lines.flatMap(({ splitId, transactionId }) =>
			splitId === null ? [] : transactionId,
		),
	);
	return new Set(
		lines.flatMap(({ transactionId, splitId, transferTransactionId }) => {
			if (splitId !== null || transferTransactionId === null) {
				return transactionId;
			}
			// The other side of a split transaction's line counts with it.
			return splitIds.has(transferTransactionId)
				? []
				: transferKey(transactionId, transferTransactionId);
		}),
	).size;
}

/** The purchases that Include Spend from Goal would add to the report. */
function countSpendFromGoal(
	db: LedgerReadDb,
	budgetId: string,
	{ startDate, endDate }: ReportDateRange,
	filter: ReportFilter,
): Pick<CashFlowExcludedCounts, "spendFromGoal" | "spendFromGoalAmount"> {
	const { mode, categoryById } = loadBudgetLedgerContext(db, budgetId);
	const isLeftOut =
		(includeSpendFromGoal: boolean) => (line: EffectiveLedgerLineItem) =>
			classifyReportLine(line, mode, categoryById, { includeSpendFromGoal }) ===
			"excluded";
	const purchases = loadOnBudgetVisibleNormalLineItems(
		db,
		budgetId,
		startDate,
		endDate,
	).filter(
		(line) =>
			filter.matchesLine(line) &&
			isLeftOut(filter.includeSpendFromGoal)(line) &&
			!isLeftOut(true)(line),
	);
	return {
		spendFromGoal: purchases.length,
		spendFromGoalAmount: purchases.reduce(
			(total, { amount }) => total - amount,
			0,
		),
	};
}

/** The normal Budget Account lines that are hidden, a transfer or a card payment. */
function loadExcludableLines(
	db: LedgerReadDb,
	budgetId: string,
	{ startDate, endDate }: ReportDateRange,
) {
	const counterpartEntry = alias(transaction, "counterpart_entry");
	const counterpartAccount = alias(financialAccount, "counterpart_account");
	const transferId = sql<
		string | null
	>`coalesce(${transactionSplit.transferTransactionId}, ${transaction.transferTransactionId})`;
	return (
		db
			.select({
				entry: transaction,
				split: transactionSplit,
				accountType: financialAccount.type,
				transferTransactionId: transferId,
				counterpart: {
					type: counterpartAccount.type,
					onBudget: counterpartAccount.onBudget,
				},
			})
			.from(transaction)
			.innerJoin(
				financialAccount,
				eq(transaction.accountId, financialAccount.id),
			)
			.leftJoin(
				transactionSplit,
				eq(transactionSplit.transactionId, transaction.id),
			)
			.leftJoin(counterpartEntry, eq(counterpartEntry.id, transferId))
			.leftJoin(
				counterpartAccount,
				eq(counterpartAccount.id, counterpartEntry.accountId),
			)
			// A split entry's own Category doesn't count; its lines' do.
			.leftJoin(
				category,
				eq(
					category.id,
					sql`case when ${transactionSplit.id} is null then ${transaction.categoryId} else ${transactionSplit.categoryId} end`,
				),
			)
			.leftJoin(categoryGroup, eq(categoryGroup.id, category.groupId))
			.where(
				and(
					eq(financialAccount.budgetId, budgetId),
					eq(financialAccount.onBudget, true),
					eq(transaction.entryKind, "normal"),
					gte(transaction.date, startDate),
					lte(transaction.date, endDate),
					or(
						eq(transaction.isHidden, true),
						isNotNull(transferId),
						eq(categoryGroup.kind, "cc_payment"),
					),
				),
			)
			.all()
			.map(({ entry, split, ...line }) => {
				const { categoryId, attributedUserId, goalId, goalLinkKind, amount } =
					split ?? entry;
				return {
					...line,
					transactionId: entry.id,
					splitId: split?.id ?? null,
					accountId: entry.accountId,
					payeeId: split?.payeeId ?? entry.payeeId,
					date: entry.date,
					createdAt: entry.createdAt,
					isHidden: entry.isHidden,
					categoryId,
					attributedUserId,
					goalId,
					goalLinkKind,
					amount,
				};
			})
	);
}

/** A Pending Transaction is uncategorized, and takes its account's attribution. */
function countPending(
	db: LedgerReadDb,
	budgetId: string,
	{ startDate, endDate }: ReportDateRange,
	filter: ReportFilter,
	now: Date,
): number {
	const accounts = new Map(
		db
			.select({
				id: financialAccount.id,
				attributedUserId: financialAccount.attributedUserId,
			})
			.from(financialAccount)
			.where(
				and(
					eq(financialAccount.budgetId, budgetId),
					eq(financialAccount.onBudget, true),
				),
			)
			.all()
			.map((account) => [account.id, account]),
	);
	return listPendingTransactions(db, budgetId, { now }).filter((pending) => {
		const account = accounts.get(pending.accountId);
		return (
			account !== undefined &&
			pending.date >= startDate &&
			pending.date <= endDate &&
			filter.matchesLine({
				transactionId: pending.id,
				splitId: null,
				accountId: account.id,
				categoryId: null,
				payeeId: null,
				attributedUserId: account.attributedUserId,
				goalId: null,
			})
		);
	}).length;
}

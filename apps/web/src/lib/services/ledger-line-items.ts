import {
	and,
	asc,
	eq,
	exists,
	gte,
	isNull,
	lte,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { alias } from "drizzle-orm/sqlite-core";
import type * as schema from "@/db/schema";
import {
	budget,
	category,
	categoryGroup,
	financialAccount,
	transaction,
	transactionSplit,
} from "@/db/schema";
import {
	type BudgetMode,
	type CategoryGroupKind,
	type Day,
	type GoalLinkKind,
	isValidMonth,
} from "@/lib/contracts/common";

export type LedgerQueryDb = BunSQLiteDatabase<typeof schema>;
/** A database or an open transaction; enough for the read helpers here. */
export type LedgerReadDb =
	LedgerQueryDb | Parameters<Parameters<LedgerQueryDb["transaction"]>[0]>[0];

export function validateMonthRange(
	startMonth: string,
	endMonth: string,
	createError: (status: 400, message: string) => Error,
): void {
	if (!isValidMonth(startMonth)) {
		throw createError(400, "Invalid startMonth (expected YYYY-MM)");
	}
	if (!isValidMonth(endMonth)) {
		throw createError(400, "Invalid endMonth (expected YYYY-MM)");
	}
	if (startMonth > endMonth) {
		throw createError(400, "startMonth must be less than or equal to endMonth");
	}
}

export interface EffectiveLedgerLineItem {
	transactionId: string;
	/** `null` for an unsplit transaction. */
	splitId: string | null;
	accountId: string;
	/** A split line without its own Payee carries its parent's. */
	payeeId: string | null;
	/** Member Attribution: `null` is Shared. */
	attributedUserId: string | null;
	/** The linked **Goal**; a split transaction's links are on its lines. */
	goalId: string | null;
	goalLinkKind: GoalLinkKind | null;
	date: string;
	/** When the transaction was entered, which orders lines of the same day. */
	createdAt: Date;
	categoryId: string | null;
	amount: number;
	/** Income and spending lines are only ever cross-boundary transfers. */
	isTransfer: boolean;
}

export interface LedgerCategoryMeta {
	id: string;
	name: string;
	groupId: string;
	groupName: string;
	groupKind: CategoryGroupKind;
}

export function loadBudgetLedgerContext(
	db: LedgerReadDb,
	budgetId: string,
): {
	mode: BudgetMode;
	categories: LedgerCategoryMeta[];
	categoryById: Map<string, LedgerCategoryMeta>;
} {
	const budgetRow = db
		.select({ mode: budget.mode })
		.from(budget)
		.where(eq(budget.id, budgetId))
		.get();
	const mode: BudgetMode = budgetRow?.mode ?? "zero_based";

	const categories = db
		.select({
			id: category.id,
			name: category.name,
			groupId: category.groupId,
			groupName: categoryGroup.name,
			groupKind: categoryGroup.kind,
		})
		.from(category)
		.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
		.where(eq(categoryGroup.budgetId, budgetId))
		.orderBy(
			asc(categoryGroup.sortOrder),
			asc(categoryGroup.id),
			asc(category.sortOrder),
			asc(category.id),
		)
		.all();

	const categoryById = new Map<string, LedgerCategoryMeta>(
		categories.map((c) => [c.id, c]),
	);

	return { mode, categories, categoryById };
}

/**
 * The Budget's expense Category Groups in its own order, with those that have no
 * Category. A group's place among them picks its color in reports.
 */
export function loadExpenseGroups(
	db: LedgerReadDb,
	budgetId: string,
): { id: string; name: string }[] {
	return db
		.select({ id: categoryGroup.id, name: categoryGroup.name })
		.from(categoryGroup)
		.where(
			and(
				eq(categoryGroup.budgetId, budgetId),
				eq(categoryGroup.kind, "expense"),
			),
		)
		.orderBy(asc(categoryGroup.sortOrder), asc(categoryGroup.id))
		.all();
}

export function linksToTrackingAccount(
	db: LedgerReadDb,
	transferId: SQLWrapper,
) {
	const linked = alias(transaction, "linked_transaction");
	const account = alias(financialAccount, "linked_account");
	return exists(
		db
			.select({ id: linked.id })
			.from(linked)
			.innerJoin(account, eq(linked.accountId, account.id))
			.where(
				and(
					eq(linked.id, transferId),
					eq(account.budgetId, financialAccount.budgetId),
					eq(account.onBudget, false),
				),
			),
	);
}

/**
 * Loads effective on-budget, visible (`isHidden = false`), normal line items within
 * [startDay, endDay], excluding Budget <-> Budget transfers (and orphaned
 * transfer links), including Budget <-> Tracking cross-boundary transfers
 * (on-budget leg only), and replacing split parent transactions with their
 * constituent split lines so amounts are never double-counted.
 *
 * Shared by Reports (both Budget Modes) and Forecast Mode budget Actual queries
 * per ADR-0002.
 */
export function loadOnBudgetVisibleNormalLineItems(
	db: LedgerReadDb,
	budgetId: string,
	startDay: Day,
	endDay: Day,
): EffectiveLedgerLineItem[] {
	const baseConditions = and(
		eq(financialAccount.budgetId, budgetId),
		eq(financialAccount.onBudget, true),
		eq(transaction.entryKind, "normal"),
		eq(transaction.isHidden, false),
		gte(transaction.date, startDay),
		lte(transaction.date, endDay),
	);

	const counterpartTx = alias(transaction, "counterpart_tx");
	const counterpartAccount = alias(financialAccount, "counterpart_account");

	const rawParents = db
		.select({
			id: transaction.id,
			accountId: transaction.accountId,
			payeeId: transaction.payeeId,
			attributedUserId: transaction.attributedUserId,
			goalId: transaction.goalId,
			goalLinkKind: transaction.goalLinkKind,
			date: transaction.date,
			createdAt: transaction.createdAt,
			categoryId: transaction.categoryId,
			amount: transaction.amount,
			transferTransactionId: transaction.transferTransactionId,
			counterpartOnBudget: counterpartAccount.onBudget,
		})
		.from(transaction)
		.innerJoin(financialAccount, eq(transaction.accountId, financialAccount.id))
		.leftJoin(
			counterpartTx,
			eq(transaction.transferTransactionId, counterpartTx.id),
		)
		.leftJoin(
			counterpartAccount,
			eq(counterpartTx.accountId, counterpartAccount.id),
		)
		.where(baseConditions)
		.all();

	const parentRows = rawParents.filter(
		(tx) =>
			tx.transferTransactionId === null || tx.counterpartOnBudget === false,
	);

	if (parentRows.length === 0) {
		return [];
	}

	const splitRows = db
		.select({
			transactionId: transactionSplit.transactionId,
			splitId: transactionSplit.id,
			accountId: transaction.accountId,
			payeeId: transactionSplit.payeeId,
			parentPayeeId: transaction.payeeId,
			attributedUserId: transactionSplit.attributedUserId,
			goalId: transactionSplit.goalId,
			goalLinkKind: transactionSplit.goalLinkKind,
			date: transaction.date,
			createdAt: transaction.createdAt,
			categoryId: transactionSplit.categoryId,
			amount: transactionSplit.amount,
			transferTransactionId: transactionSplit.transferTransactionId,
			effective:
				sql`(${transactionSplit.transferTransactionId} is null or ${linksToTrackingAccount(db, transactionSplit.transferTransactionId)})`.mapWith(
					Boolean,
				),
		})
		.from(transactionSplit)
		.innerJoin(transaction, eq(transactionSplit.transactionId, transaction.id))
		.innerJoin(financialAccount, eq(transaction.accountId, financialAccount.id))
		.where(and(baseConditions, isNull(transaction.transferTransactionId)))
		.all();

	const splitParentIds = new Set<string>();
	for (const split of splitRows) {
		splitParentIds.add(split.transactionId);
	}

	const lines: EffectiveLedgerLineItem[] = [];
	for (const tx of parentRows) {
		if (!splitParentIds.has(tx.id)) {
			lines.push({
				transactionId: tx.id,
				splitId: null,
				accountId: tx.accountId,
				payeeId: tx.payeeId,
				attributedUserId: tx.attributedUserId,
				goalId: tx.goalId,
				goalLinkKind: tx.goalLinkKind,
				date: tx.date,
				createdAt: tx.createdAt,
				categoryId: tx.categoryId,
				amount: tx.amount,
				isTransfer: tx.transferTransactionId !== null,
			});
		}
	}
	for (const split of splitRows) {
		if (!split.effective) continue;
		lines.push({
			transactionId: split.transactionId,
			splitId: split.splitId,
			accountId: split.accountId,
			payeeId: split.payeeId ?? split.parentPayeeId,
			attributedUserId: split.attributedUserId,
			goalId: split.goalId,
			goalLinkKind: split.goalLinkKind,
			date: split.date,
			createdAt: split.createdAt,
			categoryId: split.categoryId,
			amount: split.amount,
			isTransfer: split.transferTransactionId !== null,
		});
	}

	return lines;
}

/**
 * Loads every ledger entry dated within [startDay, endDay] in all of the
 * Budget's accounts, with a split one as its split lines. These are the entries
 * behind account balances, so unlike the loader above it keeps off-budget
 * accounts, `opening` and `adjustment` entries, hidden transactions and both
 * sides of every transfer.
 */
export function loadBalanceLineItems(
	db: LedgerReadDb,
	budgetId: string,
	startDay: Day,
	endDay: Day,
): EffectiveLedgerLineItem[] {
	return db
		.select({
			entry: {
				id: transaction.id,
				accountId: transaction.accountId,
				payeeId: transaction.payeeId,
				attributedUserId: transaction.attributedUserId,
				goalId: transaction.goalId,
				goalLinkKind: transaction.goalLinkKind,
				date: transaction.date,
				createdAt: transaction.createdAt,
				categoryId: transaction.categoryId,
				amount: transaction.amount,
				transferTransactionId: transaction.transferTransactionId,
			},
			split: {
				id: transactionSplit.id,
				payeeId: transactionSplit.payeeId,
				attributedUserId: transactionSplit.attributedUserId,
				goalId: transactionSplit.goalId,
				goalLinkKind: transactionSplit.goalLinkKind,
				categoryId: transactionSplit.categoryId,
				amount: transactionSplit.amount,
				transferTransactionId: transactionSplit.transferTransactionId,
			},
		})
		.from(transaction)
		.innerJoin(financialAccount, eq(transaction.accountId, financialAccount.id))
		.leftJoin(
			transactionSplit,
			eq(transactionSplit.transactionId, transaction.id),
		)
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				gte(transaction.date, startDay),
				lte(transaction.date, endDay),
			),
		)
		.all()
		.map(({ entry, split }) => {
			const {
				attributedUserId,
				goalId,
				goalLinkKind,
				categoryId,
				amount,
				transferTransactionId,
			} = split ?? entry;
			return {
				transactionId: entry.id,
				splitId: split?.id ?? null,
				accountId: entry.accountId,
				payeeId: split?.payeeId ?? entry.payeeId,
				attributedUserId,
				goalId,
				goalLinkKind,
				date: entry.date,
				createdAt: entry.createdAt,
				categoryId,
				amount,
				isTransfer: transferTransactionId !== null,
			};
		});
}

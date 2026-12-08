/**
 * Transfer auto-pairing: money moving between two linked accounts of the
 * same Budget becomes one transfer instead of two unrelated synced rows, and
 * one-click Unlink splits it back.
 *
 * Only rows Bank Sync ingested as new rows pair. A row a Convert to Transfer
 * Transaction Rule made a transfer, or that Transaction Match paired with the
 * user's own entry (including a transfer leg they entered), is never a
 * candidate, so both take precedence.
 */
import {
	and,
	asc,
	eq,
	inArray,
	isNotNull,
	isNull,
	ne,
	notExists,
	type SQL,
	sql,
} from "drizzle-orm";
import {
	bankAccountLink,
	budget,
	category,
	financialAccount,
	transaction,
	transactionSplit,
} from "@/db/schema";
import { requireBankSyncRunner } from "@/lib/bank-sync/permissions";
import type {
	TransferPairSnapshot,
	UnlinkTransferResult,
} from "@/lib/contracts/bank-sync";
import type { BudgetRole } from "@/lib/contracts/common";
import {
	addDays,
	crossBoundaryTransferRequiresCategory,
	isCrossBoundaryTransfer,
} from "@/lib/contracts/common";
import {
	type DbExecutor,
	type LedgerDb,
	ServiceError,
} from "@/lib/services/payee-service";

/** Two synced rows pair when dated at most this many days apart. */
export const TRANSFER_PAIRING_WINDOW_DAYS = 5;

interface PairableRow {
	id: string;
	accountId: string;
	date: string;
	amount: number;
	categoryId: string | null;
	onBudget: boolean;
}

/**
 * The synced rows of the Budget that may still become one side of an
 * auto-paired transfer: a normal, unreconciled, unsplit row a linked open
 * account imported, not a transfer already, not paired by Bank Sync, never
 * unlinked.
 */
function pairableRows(tx: DbExecutor, budgetId: string, ...where: SQL[]) {
	return tx
		.select({
			id: transaction.id,
			accountId: transaction.accountId,
			date: transaction.date,
			amount: transaction.amount,
			categoryId: transaction.categoryId,
			onBudget: financialAccount.onBudget,
		})
		.from(transaction)
		.innerJoin(financialAccount, eq(financialAccount.id, transaction.accountId))
		.innerJoin(
			bankAccountLink,
			eq(bankAccountLink.accountId, transaction.accountId),
		)
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				eq(financialAccount.closed, false),
				isNotNull(transaction.externalTransactionId),
				eq(transaction.entryKind, "normal"),
				eq(transaction.reconciled, false),
				eq(transaction.matchState, "none"),
				eq(transaction.transferPairUnlinked, false),
				isNull(transaction.transferTransactionId),
				ne(transaction.amount, 0),
				notExists(
					tx
						.select({ id: transactionSplit.id })
						.from(transactionSplit)
						.where(eq(transactionSplit.transactionId, transaction.id)),
				),
				...where,
			),
		);
}

/**
 * Whether the pair may become a transfer. In Zero-Based mode a transfer
 * between a Budget Account and a Tracking Account needs a Category on its
 * Budget Account side; without one the rows stay apart.
 */
function canPair(
	a: PairableRow,
	b: PairableRow,
	categoryRequired: boolean,
): boolean {
	if (!categoryRequired || !isCrossBoundaryTransfer(a, b)) return true;
	return (a.onBudget ? a : b).categoryId !== null;
}

/** Only the Budget Account side of a cross-boundary transfer keeps a Category. */
function keepsCategory(row: PairableRow, other: PairableRow): boolean {
	return row.onBudget && !other.onBudget;
}

/**
 * Auto-pairs each of `transactionIds` (rows just ingested) with a synced row
 * in another linked account of the Budget: opposite sign, exact same amount,
 * dated within ±5 days. The closest date wins, then the earlier date, then
 * the earlier row. Returns how many transfers were created.
 */
export function pairIngestedTransfers(
	tx: DbExecutor,
	budgetId: string,
	transactionIds: readonly string[],
): number {
	if (transactionIds.length === 0) return 0;
	const mode = tx
		.select({ mode: budget.mode })
		.from(budget)
		.where(eq(budget.id, budgetId))
		.get()?.mode;
	const categoryRequired =
		mode !== undefined && crossBoundaryTransferRequiresCategory(mode);
	const sources = pairableRows(
		tx,
		budgetId,
		inArray(transaction.id, [...transactionIds]),
	)
		.orderBy(asc(transaction.date), asc(transaction.id))
		.all();
	let paired = 0;
	const taken = new Set<string>();
	for (const source of sources) {
		if (taken.has(source.id)) continue;
		const distance = sql`abs(julianday(${transaction.date}) - julianday(${source.date}))`;
		const candidates = pairableRows(
			tx,
			budgetId,
			ne(transaction.accountId, source.accountId),
			eq(transaction.amount, -source.amount),
			sql`${transaction.date} between ${addDays(source.date, -TRANSFER_PAIRING_WINDOW_DAYS)} and ${addDays(source.date, TRANSFER_PAIRING_WINDOW_DAYS)}`,
		)
			.orderBy(
				asc(distance),
				asc(transaction.date),
				asc(transaction.createdAt),
				asc(transaction.id),
			)
			.all();
		const other = candidates.find(
			(candidate) =>
				!taken.has(candidate.id) &&
				canPair(source, candidate, categoryRequired),
		);
		if (!other) continue;
		pairAsTransfer(tx, source, other);
		taken.add(source.id);
		taken.add(other.id);
		paired += 1;
	}
	return paired;
}

function pairAsTransfer(tx: DbExecutor, a: PairableRow, b: PairableRow) {
	const now = new Date();
	for (const [row, other] of [
		[a, b],
		[b, a],
	] as const) {
		const snapshot: TransferPairSnapshot = { categoryId: row.categoryId };
		tx.update(transaction)
			.set({
				transferTransactionId: other.id,
				categoryId: keepsCategory(row, other) ? row.categoryId : null,
				matchState: "transfer_auto_paired",
				transferPairSnapshot: snapshot,
				updatedAt: now,
			})
			.where(eq(transaction.id, row.id))
			.run();
	}
}

/** The Category to restore, unless it was deleted while the rows were paired. */
function existingCategoryId(
	tx: DbExecutor,
	categoryId: string | null | undefined,
): string | null {
	if (!categoryId) return null;
	return (
		tx
			.select({ id: category.id })
			.from(category)
			.where(eq(category.id, categoryId))
			.get()?.id ?? null
	);
}

/**
 * Owner or Editor. Splits an auto-paired transfer back into two independent
 * synced rows, each with the Category it had before pairing. Neither row is
 * auto-paired again by later syncs.
 */
export function unlinkTransfer(
	db: LedgerDb,
	budgetId: string,
	transactionId: string,
	actorRole: BudgetRole,
): UnlinkTransferResult {
	requireBankSyncRunner(actorRole);
	return db.transaction(
		(tx) => {
			const pairedRow = (id: string) =>
				tx
					.select({
						id: transaction.id,
						matchState: transaction.matchState,
						reconciled: transaction.reconciled,
						transferTransactionId: transaction.transferTransactionId,
						snapshot: transaction.transferPairSnapshot,
					})
					.from(transaction)
					.innerJoin(
						financialAccount,
						eq(financialAccount.id, transaction.accountId),
					)
					.where(
						and(
							eq(transaction.id, id),
							eq(financialAccount.budgetId, budgetId),
						),
					)
					.get();
			const row = pairedRow(transactionId);
			if (!row) throw new ServiceError(404, "Transaction not found");
			const other = row.transferTransactionId
				? pairedRow(row.transferTransactionId)
				: undefined;
			if (
				row.matchState !== "transfer_auto_paired" ||
				!row.snapshot ||
				!other ||
				other.matchState !== "transfer_auto_paired" ||
				other.transferTransactionId !== row.id ||
				!other.snapshot
			) {
				throw new ServiceError(
					409,
					"This transaction is not an auto-paired transfer",
				);
			}
			if (row.reconciled || other.reconciled) {
				throw new ServiceError(409, "Reconciled transfers cannot be unlinked");
			}
			const now = new Date();
			for (const side of [row, other]) {
				tx.update(transaction)
					.set({
						categoryId: existingCategoryId(tx, side.snapshot?.categoryId),
						transferTransactionId: null,
						matchState: "none",
						transferPairSnapshot: null,
						transferPairUnlinked: true,
						updatedAt: now,
					})
					.where(eq(transaction.id, side.id))
					.run();
			}
			return { transactionIds: [row.id, other.id] };
		},
		{ behavior: "immediate" },
	);
}

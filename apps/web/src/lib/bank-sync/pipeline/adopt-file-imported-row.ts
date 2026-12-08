import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { payee, transaction } from "@/db/schema";
import { isImmutableToSync } from "@/lib/bank-sync/reconciliation";
import { CONTINUE, type PostedRowStage } from "./types";

/**
 * Normalizes an Original Statement or Payee for comparison across sources:
 * case and punctuation are ignored, and trailing reference codes (any
 * trailing word containing a digit, like `*AB12` or `#1234`) are dropped.
 * Returns null when nothing comparable is left.
 */
export function normalizeStatement(value: string | null): string | null {
	const words = (value ?? "")
		.toLowerCase()
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean);
	while (words.length > 0 && /\p{N}/u.test(words[words.length - 1]))
		words.pop();
	return words.length > 0 ? words.join("") : null;
}

function comparableNames(...values: (string | null)[]): Set<string> {
	const names = new Set<string>();
	for (const value of values) {
		const name = normalizeStatement(value);
		if (name) names.add(name);
	}
	return names;
}

/**
 * A posted row the account already holds from a CSV or OFX file (same date,
 * same amount, same normalized Original Statement or Payee) is already
 * present: no row is created, and the file-imported row adopts the
 * provider's id so later syncs recognize it. A reconciled file row is
 * immutable to sync: it counts as present but is never written, so each sync
 * recognizes it again. Each file row settles at most one posting per sync.
 * Runs before Transaction Match, so the user's own entries are never paired
 * with it.
 */
export const adoptFileImportedRow: PostedRowStage = (ctx, row) => {
	const names = comparableNames(row.originalStatement, row.payeeName);
	if (names.size === 0) return CONTINUE;
	const candidates = ctx.tx
		.select({
			id: transaction.id,
			originalStatement: transaction.originalStatement,
			payeeName: payee.name,
			reconciled: transaction.reconciled,
			entryKind: transaction.entryKind,
			bankConnectionId: transaction.bankConnectionId,
			externalTransactionId: transaction.externalTransactionId,
		})
		.from(transaction)
		.leftJoin(payee, eq(payee.id, transaction.payeeId))
		.where(
			and(
				eq(transaction.accountId, ctx.account.id),
				eq(transaction.date, row.date),
				eq(transaction.amount, row.amount),
				isNotNull(transaction.importId),
				isNull(transaction.externalTransactionId),
			),
		)
		.orderBy(asc(transaction.createdAt), asc(transaction.id))
		.all();
	const existing = candidates.find(
		(candidate) =>
			!ctx.settledFileRowIds.has(candidate.id) &&
			[
				...comparableNames(candidate.originalStatement, candidate.payeeName),
			].some((name) => names.has(name)),
	);
	if (!existing) return CONTINUE;
	ctx.settledFileRowIds.add(existing.id);
	if (isImmutableToSync(existing)) {
		return {
			done: true,
			outcome: "already_imported_from_file",
			transactionId: existing.id,
		};
	}
	ctx.tx
		.update(transaction)
		.set({
			externalTransactionId: row.externalTransactionId,
			bankConnectionId: ctx.connection.id,
			updatedAt: new Date(),
		})
		.where(eq(transaction.id, existing.id))
		.run();
	return {
		done: true,
		outcome: "already_imported_from_file",
		transactionId: existing.id,
	};
};

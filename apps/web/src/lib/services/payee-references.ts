import { and, eq, inArray, sql } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import {
	payee,
	scheduledTransaction,
	scheduledTransactionSplit,
	transaction,
	transactionSplit,
} from "@/db/schema";
import type { PayeeReferenceCounts } from "@/lib/contracts/ledger";
import type { DbExecutor } from "@/lib/services/payee-service";

export type PayeeReferenceKind = Exclude<keyof PayeeReferenceCounts, "total">;

/**
 * Every place a Payee can be referenced. Counting, merging and unused-payee
 * detection all iterate this list, so a new reference kind is added here only.
 */
export const PAYEE_REFERENCE_KINDS = [
	{ key: "transactions", table: transaction, column: transaction.payeeId },
	{ key: "splits", table: transactionSplit, column: transactionSplit.payeeId },
	{
		key: "scheduledTransactions",
		table: scheduledTransaction,
		column: scheduledTransaction.payeeId,
	},
	{
		key: "scheduledSplits",
		table: scheduledTransactionSplit,
		column: scheduledTransactionSplit.payeeId,
	},
] as const satisfies readonly {
	key: PayeeReferenceKind;
	table: SQLiteTable;
	column: SQLiteColumn;
}[];

export function emptyPayeeReferenceCounts(): PayeeReferenceCounts {
	const counts = { total: 0 } as PayeeReferenceCounts;
	for (const { key } of PAYEE_REFERENCE_KINDS) counts[key] = 0;
	return counts;
}

/**
 * Counts references per Payee in a Budget. Every Payee in the Budget (or every
 * requested one that belongs to it) gets an entry, with zeros when unreferenced.
 */
export function getPayeeReferenceCounts(
	db: DbExecutor,
	budgetId: string,
	payeeIds?: readonly string[],
): Map<string, PayeeReferenceCounts> {
	const counts = new Map<string, PayeeReferenceCounts>();
	const ids = payeeIds === undefined ? undefined : [...new Set(payeeIds)];
	if (ids?.length === 0) return counts;
	const scope = and(
		eq(payee.budgetId, budgetId),
		ids === undefined ? undefined : inArray(payee.id, ids),
	);

	const payees = db.select({ id: payee.id }).from(payee).where(scope).all();
	for (const { id } of payees) counts.set(id, emptyPayeeReferenceCounts());

	for (const { key, table, column } of PAYEE_REFERENCE_KINDS) {
		const rows = db
			.select({ payeeId: payee.id, count: sql<number>`count(*)` })
			.from(table)
			.innerJoin(payee, eq(payee.id, column))
			.where(scope)
			.groupBy(payee.id)
			.all();
		for (const row of rows) {
			const entry = counts.get(row.payeeId);
			if (entry) entry[key] = Number(row.count);
		}
	}

	for (const entry of counts.values())
		entry.total = PAYEE_REFERENCE_KINDS.reduce(
			(sum, { key }) => sum + entry[key],
			0,
		);
	return counts;
}

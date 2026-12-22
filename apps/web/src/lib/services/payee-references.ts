import { and, eq, inArray, sql } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import {
	payee,
	scheduledTransaction,
	scheduledTransactionSplit,
	transaction,
	transactionRule,
	transactionSplit,
} from "@/db/schema";
import {
	PAYEE_REFERENCE_KIND_KEYS,
	type PayeeReferenceCounts,
	type PayeeReferenceKind,
} from "@/lib/contracts/ledger";
import type { DbExecutor } from "@/lib/services/payee-service";
import { ruleReferenceIds } from "@/lib/transaction-rule-references";

type PayeeForeignKeyReferenceKind = Exclude<
	PayeeReferenceKind,
	"transactionRules"
>;

/** The SQL foreign-key column each ledger reference kind points at a Payee with. */
const PAYEE_REFERENCE_COLUMNS = {
	transactions: { table: transaction, column: transaction.payeeId },
	splits: { table: transactionSplit, column: transactionSplit.payeeId },
	scheduledTransactions: {
		table: scheduledTransaction,
		column: scheduledTransaction.payeeId,
	},
	scheduledSplits: {
		table: scheduledTransactionSplit,
		column: scheduledTransactionSplit.payeeId,
	},
} as const satisfies Record<
	PayeeForeignKeyReferenceKind,
	{ table: SQLiteTable; column: SQLiteColumn }
>;

/**
 * SQL foreign-key tables that point at a Payee. `PayeeMergeService` repoints
 * these columns directly, while JSON Transaction Rule references are counted
 * via `ruleReferenceIds` and repointed through `PayeeMergeHooks`.
 */
export const PAYEE_FOREIGN_KEY_KINDS = (
	Object.keys(PAYEE_REFERENCE_COLUMNS) as PayeeForeignKeyReferenceKind[]
).map((key) => ({
	key,
	...PAYEE_REFERENCE_COLUMNS[key],
}));

export function emptyPayeeReferenceCounts(): PayeeReferenceCounts {
	const counts = { total: 0 } as PayeeReferenceCounts;
	for (const key of PAYEE_REFERENCE_KIND_KEYS) counts[key] = 0;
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
	if (counts.size === 0) return counts;

	for (const { key, table, column } of PAYEE_FOREIGN_KEY_KINDS) {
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

	const rules = db
		.select({
			conditions: transactionRule.conditions,
			actions: transactionRule.actions,
		})
		.from(transactionRule)
		.where(eq(transactionRule.budgetId, budgetId))
		.all();
	for (const rule of rules) {
		for (const payeeId of ruleReferenceIds(rule, "payee")) {
			const entry = counts.get(payeeId);
			if (entry) entry.transactionRules += 1;
		}
	}

	for (const entry of counts.values())
		entry.total = PAYEE_REFERENCE_KIND_KEYS.reduce(
			(sum, key) => sum + entry[key],
			0,
		);
	return counts;
}

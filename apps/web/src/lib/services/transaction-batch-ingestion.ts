import { and, eq } from "drizzle-orm";
import { financialAccount, transaction } from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import type * as Ledger from "@/lib/contracts/ledger";
import {
	type DbExecutor,
	type LedgerDb,
	requireWriteRole,
	ServiceError,
} from "@/lib/services/payee-service";
import {
	type BudgetRuleSet,
	loadBudgetRuleSet,
} from "@/lib/services/rule-engine-service";
import { createEntryApplyingRules } from "@/lib/services/transaction-rule-create";
import { createTransactionEntry } from "@/lib/services/transaction-service";

/** The most items one companion batch may carry (ADR-0008). */
export const MAX_TRANSACTION_BATCH_ITEMS = 500;

/** One transaction a companion app sends for ingestion. */
export interface TransactionBatchItem {
	draft: Ledger.CreateTransactionInput;
	/**
	 * The sender's stable id for the transaction. A second item with the same
	 * id on the same account, in this batch or any later one, is a duplicate.
	 */
	importId: string | null;
	/** Run the Budget's Transaction Rules on the draft before saving it. */
	applyRules: boolean;
}

export type TransactionBatchOutcome =
	| { status: "created"; transactionId: string }
	| { status: "duplicate"; transactionId: string }
	| { status: "failed"; error: ServiceError };

type WriteTransaction = Parameters<Parameters<LedgerDb["transaction"]>[0]>[0];

function existingImport(
	tx: DbExecutor,
	budgetId: string,
	accountId: string,
	importId: string,
): string | null {
	const row = tx
		.select({ id: transaction.id })
		.from(transaction)
		.innerJoin(financialAccount, eq(financialAccount.id, transaction.accountId))
		.where(
			and(
				eq(transaction.accountId, accountId),
				eq(transaction.importId, importId),
				eq(financialAccount.budgetId, budgetId),
			),
		)
		.get();
	return row?.id ?? null;
}

function ingestItem(
	tx: WriteTransaction,
	budgetId: string,
	loadRuleSet: () => BudgetRuleSet,
	item: TransactionBatchItem,
): TransactionBatchOutcome {
	const { draft, importId } = item;
	if (importId !== null) {
		const existing = existingImport(tx, budgetId, draft.accountId, importId);
		if (existing) return { status: "duplicate", transactionId: existing };
	}
	try {
		// A savepoint, so a refused item leaves none of its writes behind.
		const transactionId = tx.transaction((itemTx) => {
			const created = item.applyRules
				? createEntryApplyingRules(itemTx, budgetId, loadRuleSet(), draft)
				: createTransactionEntry(itemTx, budgetId, draft);
			if (importId !== null) {
				// The write lock makes the check above authoritative; the unique
				// (account, import id) index still refuses a second row outright.
				itemTx
					.update(transaction)
					.set({ importId })
					.where(eq(transaction.id, created.id))
					.run();
			}
			return created.id;
		});
		return { status: "created", transactionId };
	} catch (error) {
		if (error instanceof ServiceError) return { status: "failed", error };
		throw error;
	}
}

/**
 * Companion batch ingestion through `/api/v1` (ADR-0004, ADR-0008): creates each item in one write
 * transaction, in order. An item whose `importId` its account already has is
 * a duplicate and is skipped; an item the ledger refuses fails alone, leaving
 * no partial writes. Either way the rest of the batch still lands. Returns one
 * outcome per item, in item order.
 */
export function ingestTransactionBatch(
	db: LedgerDb,
	budgetId: string,
	items: readonly TransactionBatchItem[],
	actorRole: BudgetRole,
): TransactionBatchOutcome[] {
	requireWriteRole(actorRole);
	if (items.length > MAX_TRANSACTION_BATCH_ITEMS) {
		throw new ServiceError(
			422,
			`A batch holds at most ${MAX_TRANSACTION_BATCH_ITEMS} transactions`,
		);
	}
	return db.transaction(
		(tx) => {
			let ruleSet: BudgetRuleSet | undefined;
			const loadRuleSet = () => {
				ruleSet ??= loadBudgetRuleSet(tx, budgetId);
				return ruleSet;
			};
			return items.map((item) => ingestItem(tx, budgetId, loadRuleSet, item));
		},
		{ behavior: "immediate" },
	);
}

import type { BudgetRole } from "@/lib/contracts/common";
import type * as Ledger from "@/lib/contracts/ledger";
import { type LedgerDb, requireWriteRole } from "@/lib/services/payee-service";
import { loadBudgetRuleSet } from "@/lib/services/rule-engine-service";
import {
	createRuleOutcomeEntry,
	newRowRuleSubject,
} from "@/lib/services/rule-outcome";
import { TransactionService } from "@/lib/services/transaction-service";

/**
 * Creates one transaction after running the Budget's Transaction Rules cascade
 * (and Payee fallback) on the draft, as ingestion does. Explicit split lines
 * are kept: an already split draft is never Auto-Split. A Convert to Transfer
 * links an existing counterpart or creates one, as on import.
 */
export function createTransactionApplyingRules(
	db: LedgerDb,
	budgetId: string,
	draft: Ledger.CreateTransactionInput,
	actorRole: BudgetRole,
): Ledger.TransactionDto {
	requireWriteRole(actorRole);
	const id = db.transaction(
		(tx) => {
			const ruleSet = loadBudgetRuleSet(tx, budgetId);
			const subject = newRowRuleSubject(tx, ruleSet.catalog, {
				...draft,
				isSplit: (draft.splits?.length ?? 0) > 0,
			});
			const outcome = ruleSet.evaluate(subject);
			return createRuleOutcomeEntry(tx, budgetId, draft, outcome).id;
		},
		{ behavior: "immediate" },
	);
	return new TransactionService(db).getById(budgetId, id);
}

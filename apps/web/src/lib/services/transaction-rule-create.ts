import type * as Ledger from "@/lib/contracts/ledger";
import type { DbExecutor } from "@/lib/services/payee-service";
import {
	addCatalogPayee,
	type BudgetRuleSet,
} from "@/lib/services/rule-engine-service";
import {
	createRuleOutcomeEntry,
	newRowRuleSubject,
} from "@/lib/services/rule-outcome";

/**
 * Creates one transaction inside the caller's write transaction after running
 * an already loaded rule set's Transaction Rules cascade (and Payee fallback)
 * on the draft, as ingestion does. Explicit split lines are kept: an already
 * split draft is never Auto-Split. A Convert to Transfer links an existing
 * counterpart or creates one, as on import. A Payee the save creates is added
 * to `ruleSet.catalog`, so later drafts in the same run reuse it. The caller
 * checks the actor's role.
 */
export function createEntryApplyingRules(
	tx: DbExecutor,
	budgetId: string,
	ruleSet: BudgetRuleSet,
	draft: Ledger.CreateTransactionInput,
): Ledger.TransactionDto {
	const subject = newRowRuleSubject(tx, ruleSet.catalog, {
		...draft,
		isSplit: (draft.splits?.length ?? 0) > 0,
	});
	const created = createRuleOutcomeEntry(
		tx,
		budgetId,
		draft,
		ruleSet.evaluate(subject),
	);
	if (
		created.payeeId !== null &&
		created.payeeName !== null &&
		!ruleSet.catalog.payeesById.has(created.payeeId)
	) {
		addCatalogPayee(ruleSet.catalog, {
			id: created.payeeId,
			name: created.payeeName,
			autoCategoryId: null,
		});
	}
	return created;
}

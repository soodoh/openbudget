import type { bankAccountLink, financialAccount } from "@/db/schema";
import type { ProviderTransaction } from "@/lib/bank-sync/types";
import type { BankSyncProviderId } from "@/lib/contracts/common";
import type { DbExecutor } from "@/lib/services/payee-service";
import type { BudgetRuleSet } from "@/lib/services/rule-engine-service";

export type BankAccountLinkRow = typeof bankAccountLink.$inferSelect;
export type LinkedAccountRow = typeof financialAccount.$inferSelect;

/** Everything a stage may read while one linked account's rows are applied. */
export interface PostedRowContext {
	/** The sync's open write transaction (synchronous: never await in a stage). */
	tx: DbExecutor;
	budgetId: string;
	account: LinkedAccountRow;
	link: BankAccountLinkRow;
	connection: { id: string; provider: BankSyncProviderId };
	/** Loaded once per sync; Payees created by rules are added to its catalog. */
	ruleSet: BudgetRuleSet;
	now: Date;
	/** File-imported rows a posting already settled in this sync. */
	settledFileRowIds: Set<string>;
}

/**
 * A stage either passes the row on (`done: false`) or settles it. `outcome`
 * names what happened (e.g. `"ingested"`); the runner counts outcomes.
 */
export type StageOutcome =
	| { done: false }
	| { done: true; outcome: string; transactionId?: string };

/**
 * One step of the posted-row pipeline. Stages run in the order listed in
 * `pipeline/index.ts`; the first that settles the row stops the rest.
 */
export type PostedRowStage = (
	ctx: PostedRowContext,
	row: ProviderTransaction,
) => StageOutcome;

export const CONTINUE: StageOutcome = { done: false };

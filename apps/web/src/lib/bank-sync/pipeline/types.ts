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

/** What became of one posted row: the stage that settled it says which. */
export type PostedRowOutcome =
	| "deleted_by_user"
	| "before_sync_start_date"
	| "reconciled_kept"
	| "already_synced"
	| "already_imported_from_file"
	| "matched_entered_now"
	| "matched"
	| "before_reconciliation_cutoff"
	| "ingested";

/** Every outcome a sync counts: posted rows, Pending Transactions, balances. */
export type StageOutcomeKind =
	| PostedRowOutcome
	| "pending_added"
	| "pending_refreshed"
	| "pending_expired"
	| "balance_kept"
	| "balance_unchanged"
	| "balance_adjusted"
	| "holding_added"
	| "holding_updated"
	| "holding_removed"
	| "reconciled_removal_kept"
	| "transfer_auto_paired";

/** How many rows (or balances) ended in each outcome. */
export type OutcomeCounts = Partial<Record<StageOutcomeKind, number>>;

/** Adds `from`'s counts to `into`. */
export function addOutcomeCounts(into: OutcomeCounts, from: OutcomeCounts) {
	for (const kind of Object.keys(from) as StageOutcomeKind[]) {
		into[kind] = (into[kind] ?? 0) + (from[kind] ?? 0);
	}
}

/**
 * A stage either passes the row on (`done: false`) or settles it. `outcome`
 * names what happened (e.g. `"ingested"`); the runner counts outcomes.
 */
export type StageOutcome =
	| { done: false }
	| { done: true; outcome: PostedRowOutcome; transactionId?: string };

/**
 * One step of the posted-row pipeline. Stages run in the order listed in
 * `pipeline/index.ts`; the first that settles the row stops the rest.
 */
export type PostedRowStage = (
	ctx: PostedRowContext,
	row: ProviderTransaction,
) => StageOutcome;

export const CONTINUE: StageOutcome = { done: false };

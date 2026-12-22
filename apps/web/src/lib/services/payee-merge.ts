import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { payee } from "@/db/schema";
import { type BudgetRole, isSystemPayeeName } from "@/lib/contracts/common";
import type { MergePayeesInput, PayeeSummary } from "@/lib/contracts/ledger";
import { PAYEE_FOREIGN_KEY_KINDS } from "@/lib/services/payee-references";
import {
	type DbExecutor,
	type LedgerDb,
	ledgerInput,
	PayeeService,
	requireWriteRole,
	ServiceError,
} from "@/lib/services/payee-service";
import { repointSavedReportPayees } from "@/lib/services/saved-report-service";

export interface PayeeMergedContext {
	/** The merge's database transaction; writes made here commit or roll back with it. */
	tx: DbExecutor;
	budgetId: string;
	survivorId: string;
	sourceIds: string[];
	/** Names of the deleted source Payees, in `sourceIds` order. */
	sourceNames: string[];
	/** The merge dialog's "Create Rename Payee rule" checkbox. */
	createRenameRule: boolean;
	actorRole: BudgetRole;
}

/**
 * Per-merge follow-up seam for spec #48 ("Create Rename Payee Transaction
 * Rule"). Runs inside the merge transaction; throwing rolls the merge back.
 */
export interface PayeeMergeHooks {
	onMerged?: (context: PayeeMergedContext) => void;
}

const mergeInput = z.object({
	survivorId: z.string().min(1),
	sourceIds: z.array(z.string().min(1)).min(1),
	createRenameRule: z.boolean().default(false),
});

/** Atomic Merge Payees: folds source Payees into a surviving Payee. */
export class PayeeMergeService {
	constructor(private readonly db: LedgerDb) {}

	/**
	 * Repoints every reference kind from the sources to the survivor, including
	 * Saved Report filters, then deletes the sources, in one transaction. The survivor keeps its own name,
	 * Hide and auto-categorization settings; its next qualifying save relearns.
	 */
	merge(
		budgetId: string,
		draft: MergePayeesInput,
		actorRole: BudgetRole,
		hooks: PayeeMergeHooks = {},
	): PayeeSummary {
		requireWriteRole(actorRole);
		const input = ledgerInput(mergeInput, draft);
		const sourceIds = [...new Set(input.sourceIds)];
		const { survivorId } = input;
		if (sourceIds.includes(survivorId)) {
			throw new ServiceError(422, "A payee can't be merged into itself");
		}
		return this.db.transaction(
			(tx) => {
				const rows = tx
					.select({ id: payee.id, name: payee.name })
					.from(payee)
					.where(
						and(
							eq(payee.budgetId, budgetId),
							inArray(payee.id, [survivorId, ...sourceIds]),
						),
					)
					.all();
				const names = new Map(rows.map(({ id, name }) => [id, name]));
				if (names.size !== sourceIds.length + 1) {
					throw new ServiceError(404, "Payee not found");
				}
				const sourceNames = sourceIds.map((id) => names.get(id) as string);
				const system = sourceNames.find(isSystemPayeeName);
				if (system !== undefined) {
					throw new ServiceError(
						422,
						`System payee "${system}" can't be merged into another payee`,
					);
				}

				// The payee FKs are ON DELETE SET NULL, so repoint before deleting.
				for (const { table, column } of PAYEE_FOREIGN_KEY_KINDS) {
					tx.update(table)
						.set({ payeeId: survivorId })
						.where(inArray(column, sourceIds))
						.run();
				}
				repointSavedReportPayees(tx, budgetId, sourceIds, survivorId);
				tx.delete(payee)
					.where(
						and(eq(payee.budgetId, budgetId), inArray(payee.id, sourceIds)),
					)
					.run();

				hooks.onMerged?.({
					tx,
					budgetId,
					survivorId,
					sourceIds,
					sourceNames,
					createRenameRule: input.createRenameRule,
					actorRole,
				});
				return new PayeeService(tx).getById(budgetId, survivorId);
			},
			{ behavior: "immediate" },
		);
	}
}

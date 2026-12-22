import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { payee } from "@/db/schema";
import { type BudgetRole, isSystemPayeeName } from "@/lib/contracts/common";
import type { MergePayeesInput, PayeeSummary } from "@/lib/contracts/ledger";
import {
	type LedgerDb,
	ledgerInput,
	PayeeService,
	requireWriteRole,
	ServiceError,
} from "@/lib/services/payee-service";
import { repointReferences } from "@/lib/services/reference-repointing";
import { createRenamePayeeRules } from "@/lib/services/transaction-rule-payee-merge";

const mergeInput = z.object({
	survivorId: z.string().min(1),
	sourceIds: z.array(z.string().min(1)).min(1),
	createRenameRule: z.boolean().default(false),
});

/** Atomic Merge Payees: folds source Payees into a surviving Payee. */
export class PayeeMergeService {
	constructor(private readonly db: LedgerDb) {}

	/**
	 * Repoints every reference from the sources to the survivor, deletes the
	 * sources, then adds the Rename Payee rules if asked, in one transaction. The
	 * survivor keeps its own name, Hide and auto-categorization settings; its next
	 * qualifying save relearns.
	 */
	merge(
		budgetId: string,
		draft: MergePayeesInput,
		actorRole: BudgetRole,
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
				const sources = sourceIds.map((id) => ({
					id,
					name: names.get(id) as string,
				}));
				const sourceNames = sources.map(({ name }) => name);
				const system = sourceNames.find(isSystemPayeeName);
				if (system !== undefined) {
					throw new ServiceError(
						422,
						`System payee "${system}" can't be merged into another payee`,
					);
				}

				repointReferences(tx, budgetId, "payee", sources, survivorId);
				tx.delete(payee)
					.where(
						and(eq(payee.budgetId, budgetId), inArray(payee.id, sourceIds)),
					)
					.run();

				if (input.createRenameRule) {
					createRenamePayeeRules(tx, {
						budgetId,
						survivorId,
						sourceNames,
						actorRole,
					});
				}
				return new PayeeService(tx).getById(budgetId, survivorId);
			},
			{ behavior: "immediate" },
		);
	}
}

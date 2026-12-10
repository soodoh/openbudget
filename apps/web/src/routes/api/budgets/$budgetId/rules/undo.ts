import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { withAttachmentCleanup } from "@/lib/attachments/storage-deletion";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { UndoTransactionRuleApplyInput } from "@/lib/contracts/transaction-rules";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";
import { TransactionRuleApplyService } from "@/lib/services/transaction-rule-apply-service";

const service = new TransactionRuleApplyService(db);

/** Undoes the Budget's latest retroactive apply, or refuses as a whole. */
export const Route = createFileRoute("/api/budgets/$budgetId/rules/undo")({
	server: {
		handlers: {
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					const input = (await readLedgerJson(
						request,
					)) as UndoTransactionRuleApplyInput;
					// Undo deletes the transfer counterparts the batch created.
					return withAttachmentCleanup(db, () =>
						service.undo(params.budgetId, input, access.budgetRole),
					);
				}),
		},
	},
});

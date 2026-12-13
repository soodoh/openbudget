import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { withAttachmentCleanup } from "@/lib/attachments/storage-deletion";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type {
	DeleteTransactionInput,
	UpdateTransactionInput,
} from "@/lib/contracts/ledger";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";
import { TransactionService } from "@/lib/services/transaction-service";

const service = new TransactionService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/transactions/$transactionId",
)({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					return service.getById(params.budgetId, params.transactionId);
				}),
			PATCH: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					const input = (await readLedgerJson(
						request,
					)) as UpdateTransactionInput;
					// Unpairing a transfer, or dropping a split transfer line, deletes
					// the counterpart.
					return withAttachmentCleanup(db, () =>
						service.update(
							params.budgetId,
							params.transactionId,
							input,
							access.budgetRole,
						),
					);
				}),
			DELETE: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					const input = request.body
						? ((await readLedgerJson(request)) as DeleteTransactionInput)
						: undefined;
					await withAttachmentCleanup(db, () =>
						service.delete(
							params.budgetId,
							params.transactionId,
							access.budgetRole,
							input,
						),
					);
					return { ok: true };
				}),
		},
	},
});

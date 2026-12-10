import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { withAttachmentCleanup } from "@/lib/attachments/storage-deletion";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { BulkTransactionInput } from "@/lib/contracts/ledger";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";
import { TransactionService } from "@/lib/services/transaction-service";

const service = new TransactionService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/transactions/bulk",
)({
	server: {
		handlers: {
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					const input = (await readLedgerJson(request)) as BulkTransactionInput;
					return withAttachmentCleanup(db, () =>
						service.bulkAction(params.budgetId, input, access.budgetRole),
					);
				}),
		},
	},
});

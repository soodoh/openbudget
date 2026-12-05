import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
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
					return service.bulkAction(
						params.budgetId,
						(await readLedgerJson(request)) as BulkTransactionInput,
						access.budgetRole,
					);
				}),
		},
	},
});

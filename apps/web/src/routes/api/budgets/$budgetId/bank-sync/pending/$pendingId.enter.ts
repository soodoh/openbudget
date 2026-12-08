import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { enterPendingTransaction } from "@/lib/bank-sync/pending-transactions";
import { ledgerResponse } from "@/lib/services/payee-service";

/** Enter Now (Owner or Editor): promotes a Pending Transaction into the ledger. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/bank-sync/pending/$pendingId/enter",
)({
	server: {
		handlers: {
			POST: ({ request, params: { budgetId, pendingId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					return enterPendingTransaction(db, budgetId, pendingId, budgetRole);
				}),
		},
	},
});

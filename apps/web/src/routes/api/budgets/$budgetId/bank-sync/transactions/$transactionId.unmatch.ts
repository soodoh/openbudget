import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { unmatchTransaction } from "@/lib/bank-sync/transaction-match";
import { ledgerResponse } from "@/lib/services/payee-service";

/** Unmatch (Owner or Editor): splits a Transaction Match back into two rows. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/bank-sync/transactions/$transactionId/unmatch",
)({
	server: {
		handlers: {
			POST: ({ request, params: { budgetId, transactionId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					return unmatchTransaction(db, budgetId, transactionId, budgetRole);
				}),
		},
	},
});

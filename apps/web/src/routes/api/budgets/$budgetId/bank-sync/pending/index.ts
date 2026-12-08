import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { listPendingTransactions } from "@/lib/bank-sync/pending-transactions";
import { ledgerResponse } from "@/lib/services/payee-service";

/** The Budget's Pending Transactions (any member), for the Register. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/bank-sync/pending/",
)({
	server: {
		handlers: {
			GET: ({ request, params: { budgetId } }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, budgetId);
					return listPendingTransactions(db, budgetId);
				}),
		},
	},
});

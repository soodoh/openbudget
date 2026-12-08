import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { unlinkTransfer } from "@/lib/bank-sync/transfer-pairing";
import { ledgerResponse } from "@/lib/services/payee-service";

/** Unlink (Owner or Editor): splits an auto-paired transfer into two rows. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/bank-sync/transactions/$transactionId/unlink",
)({
	server: {
		handlers: {
			POST: ({ request, params: { budgetId, transactionId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					return unlinkTransfer(db, budgetId, transactionId, budgetRole);
				}),
		},
	},
});

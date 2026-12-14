import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { BankConnectionService } from "@/lib/bank-sync/bank-connection-service";
import { ledgerResponse } from "@/lib/services/payee-service";

const service = new BankConnectionService(db);

/**
 * Owner only: prepares non-secret Update Mode widget parameters (Plaid Link
 * Update Mode token or Teller Connect enrollment metadata) from the vault.
 */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/bank-sync/connections/$connectionId/reconnect-session",
)({
	server: {
		handlers: {
			POST: ({ request, params: { budgetId, connectionId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					return service.createReconnectSession(
						budgetId,
						connectionId,
						budgetRole,
					);
				}),
		},
	},
});

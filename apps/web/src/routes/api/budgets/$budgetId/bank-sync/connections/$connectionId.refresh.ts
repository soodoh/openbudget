import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { BankConnectionService } from "@/lib/bank-sync/bank-connection-service";
import { ledgerResponse } from "@/lib/services/payee-service";

const service = new BankConnectionService(db);

/** Re-reads the provider's account list and records the connection's health. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/bank-sync/connections/$connectionId/refresh",
)({
	server: {
		handlers: {
			POST: ({ request, params: { budgetId, connectionId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					return service.refresh(budgetId, connectionId, budgetRole);
				}),
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { BankConnectionService } from "@/lib/bank-sync/bank-connection-service";
import { ledgerResponse } from "@/lib/services/payee-service";

const service = new BankConnectionService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/bank-sync/connections/$connectionId",
)({
	server: {
		handlers: {
			DELETE: ({ request, params: { budgetId, connectionId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					service.disconnect(budgetId, connectionId, budgetRole);
					return { ok: true };
				}),
		},
	},
});

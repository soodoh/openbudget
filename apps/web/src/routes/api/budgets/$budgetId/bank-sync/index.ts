import { createFileRoute } from "@tanstack/react-router";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { getBankSyncOverview } from "@/lib/services/bank-sync-service";
import { ledgerResponse } from "@/lib/services/payee-service";

export const Route = createFileRoute("/api/budgets/$budgetId/bank-sync/")({
	server: {
		handlers: {
			GET: ({ request, params: { budgetId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					return getBankSyncOverview(budgetRole);
				}),
		},
	},
});

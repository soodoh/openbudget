import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { BankAccountLinkService } from "@/lib/bank-sync/account-link-service";
import { ledgerResponse } from "@/lib/services/payee-service";

const service = new BankAccountLinkService(db);

/** Sync Now (Owner or Editor): pulls new rows for every linked account. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/bank-sync/connections/$connectionId/sync",
)({
	server: {
		handlers: {
			POST: ({ request, params: { budgetId, connectionId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					return service.syncNow(budgetId, connectionId, budgetRole);
				}),
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { UpdateDashboardPreferencesInput } from "@/lib/contracts/dashboard";
import { DashboardPreferencesService } from "@/lib/services/dashboard-preferences-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const preferences = new DashboardPreferencesService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/dashboard/preferences",
)({
	server: {
		handlers: {
			GET: ({ request, params: { budgetId } }) =>
				ledgerResponse(async () => {
					const { user } = await requireBudgetAccess(request, budgetId);
					return Response.json(preferences.get(user.id, budgetId), {
						headers: { "Cache-Control": "no-store" },
					});
				}),
			PUT: ({ request, params: { budgetId } }) =>
				ledgerResponse(async () => {
					const { user } = await requireBudgetAccess(request, budgetId);
					return preferences.update(
						user.id,
						budgetId,
						(await readLedgerJson(request)) as UpdateDashboardPreferencesInput,
					);
				}),
		},
	},
});

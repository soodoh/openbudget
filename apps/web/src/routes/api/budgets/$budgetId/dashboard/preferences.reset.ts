import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { DashboardPreferencesService } from "@/lib/services/dashboard-preferences-service";
import { ledgerResponse } from "@/lib/services/payee-service";

const preferences = new DashboardPreferencesService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/dashboard/preferences/reset",
)({
	server: {
		handlers: {
			POST: ({ request, params: { budgetId } }) =>
				ledgerResponse(async () => {
					const { user } = await requireBudgetAccess(request, budgetId);
					return preferences.reset(user.id, budgetId);
				}),
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { updateDashboardPreferencesInput } from "@/lib/contracts/dashboard";
import { DashboardPreferencesService } from "@/lib/services/dashboard-preferences-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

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
					const input = ledgerInput(
						updateDashboardPreferencesInput,
						await readLedgerJson(request),
					);
					return preferences.update(user.id, budgetId, input);
				}),
		},
	},
});

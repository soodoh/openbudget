import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
import { DashboardService } from "@/lib/services/dashboard-service";
import { ledgerResponse } from "@/lib/services/payee-service";

const dashboardService = new DashboardService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/dashboard/")({
	server: {
		handlers: {
			GET: ({ request, params: { budgetId } }) =>
				ledgerResponse(async () => {
					const { user } = await requireCaughtUpBudget(request, budgetId);
					return Response.json(
						await dashboardService.getDashboard(user.id, budgetId),
						{
							headers: { "Cache-Control": "no-store" },
						},
					);
				}),
		},
	},
});

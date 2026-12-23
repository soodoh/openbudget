import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
import { forecastMonthParams } from "@/lib/contracts/forecast";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { ledgerInput, ledgerResponse } from "@/lib/services/payee-service";

const service = new ForecastPlanningService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/forecast/month")({
	server: {
		handlers: {
			GET: async ({ request, params: { budgetId } }) => {
				await requireCaughtUpBudget(request, budgetId);
				const url = new URL(request.url);
				return ledgerResponse(() => {
					const { month } = ledgerInput(forecastMonthParams, {
						month: url.searchParams.get("month"),
					});
					return service.getMonth(budgetId, month);
				});
			},
		},
	},
});

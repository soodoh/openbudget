import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
import { forecastCalendarParams } from "@/lib/contracts/forecast";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { ledgerInput, ledgerResponse } from "@/lib/services/payee-service";

const service = new ForecastPlanningService(db);

/** The Yearly Budget Calendar (`YYYY-01` through `YYYY-12`) of a Forecast. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/forecast/calendar",
)({
	server: {
		handlers: {
			GET: async ({ request, params: { budgetId } }) => {
				await requireCaughtUpBudget(request, budgetId);
				const url = new URL(request.url);
				return ledgerResponse(() => {
					const { year } = ledgerInput(forecastCalendarParams, {
						year: url.searchParams.get("year"),
					});
					return service.getYearlyCalendar(budgetId, year);
				});
			},
		},
	},
});

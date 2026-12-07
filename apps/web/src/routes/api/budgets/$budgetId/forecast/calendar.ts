import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { forecastCalendarParams } from "@/lib/contracts/forecast";
import { BudgetLoadService } from "@/lib/services/budget-load-service";
import { ledgerInput, ledgerResponse } from "@/lib/services/payee-service";

const loadService = new BudgetLoadService(db);

/** The Yearly Budget Calendar (`YYYY-01` through `YYYY-12`) of a Forecast. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/forecast/calendar",
)({
	server: {
		handlers: {
			GET: async ({ request, params: { budgetId } }) => {
				await requireBudgetAccess(request, budgetId);
				const url = new URL(request.url);
				return ledgerResponse(() => {
					const { year } = ledgerInput(forecastCalendarParams, {
						year: url.searchParams.get("year"),
					});
					return loadService.loadForecastCalendar(budgetId, year);
				});
			},
		},
	},
});

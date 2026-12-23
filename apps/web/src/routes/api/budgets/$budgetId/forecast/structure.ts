import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
import { forecastStructureParams } from "@/lib/contracts/forecast";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import { ledgerInput, ledgerResponse } from "@/lib/services/payee-service";

const service = new ForecastPlanningService(db);

/** Forecast structure, Rollover settings, and optional month Flex breakdown. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/forecast/structure",
)({
	server: {
		handlers: {
			GET: async ({ request, params: { budgetId } }) => {
				await requireCaughtUpBudget(request, budgetId);
				const url = new URL(request.url);
				return ledgerResponse(() => {
					const rawMonth = url.searchParams.get("month");
					const { month } = ledgerInput(forecastStructureParams, {
						month: rawMonth === null ? undefined : rawMonth,
					});
					return service.getStructure(budgetId, month);
				});
			},
		},
	},
});

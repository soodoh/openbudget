import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { forecastMonthParams } from "@/lib/contracts/forecast";
import { BudgetLoadService } from "@/lib/services/budget-load-service";
import { ledgerInput, ledgerResponse } from "@/lib/services/payee-service";

const loadService = new BudgetLoadService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/forecast/month")({
	server: {
		handlers: {
			GET: async ({ request, params: { budgetId } }) => {
				await requireBudgetAccess(request, budgetId);
				const url = new URL(request.url);
				return ledgerResponse(() => {
					const { month } = ledgerInput(forecastMonthParams, {
						month: url.searchParams.get("month"),
					});
					return loadService.loadForecastMonth(budgetId, month);
				});
			},
		},
	},
});

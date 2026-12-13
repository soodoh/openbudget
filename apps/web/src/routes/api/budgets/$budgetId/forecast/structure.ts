import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { forecastStructureParams } from "@/lib/contracts/forecast";
import { BudgetLoadService } from "@/lib/services/budget-load-service";
import { ledgerInput, ledgerResponse } from "@/lib/services/payee-service";

const loadService = new BudgetLoadService(db);

/** Workspace structure, Rollover settings, and optional month Flex breakdown. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/forecast/structure",
)({
	server: {
		handlers: {
			GET: async ({ request, params: { budgetId } }) => {
				await requireBudgetAccess(request, budgetId);
				const url = new URL(request.url);
				return ledgerResponse(() => {
					const rawMonth = url.searchParams.get("month");
					const { month } = ledgerInput(forecastStructureParams, {
						month: rawMonth === null ? undefined : rawMonth,
					});
					return loadService.loadForecastStructure(budgetId, month);
				});
			},
		},
	},
});

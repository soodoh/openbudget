import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import { BudgetLoadService } from "../../../../../lib/services/budget-load-service";
import { ledgerResponse } from "../../../../../lib/services/payee-service";

const loadService = new BudgetLoadService(db);

/** The occurrences one schedule posted or had linked, for All Recurring. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/scheduled-transactions/$scheduleId/history",
)({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId);
					return loadService.loadScheduleHistory(
						params.budgetId,
						params.scheduleId,
					);
				}),
		},
	},
});

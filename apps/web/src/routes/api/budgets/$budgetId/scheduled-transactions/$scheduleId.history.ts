import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireCaughtUpBudget } from "../../../../../lib/caught-up-budget";
import { ledgerResponse } from "../../../../../lib/services/payee-service";
import { RecurringService } from "../../../../../lib/services/recurring-service";

const service = new RecurringService(db);

/** The occurrences one schedule posted or had linked, for All Recurring. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/scheduled-transactions/$scheduleId/history",
)({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireCaughtUpBudget(request, params.budgetId);
					return service.getScheduleHistory(params.budgetId, params.scheduleId);
				}),
		},
	},
});

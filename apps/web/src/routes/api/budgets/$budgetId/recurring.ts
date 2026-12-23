import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
import { recurringMonthParams } from "@/lib/contracts/recurring";
import { ledgerInput, ledgerResponse } from "@/lib/services/payee-service";
import { RecurringService } from "@/lib/services/recurring-service";

const service = new RecurringService(db);

/** One month of Scheduled Transaction occurrences for the Recurring page. */
export const Route = createFileRoute("/api/budgets/$budgetId/recurring")({
	server: {
		handlers: {
			GET: async ({ request, params: { budgetId } }) => {
				await requireCaughtUpBudget(request, budgetId);
				const url = new URL(request.url);
				return ledgerResponse(() => {
					const { month } = ledgerInput(recurringMonthParams, {
						month: url.searchParams.get("month"),
					});
					return service.getMonth(budgetId, month);
				});
			},
		},
	},
});

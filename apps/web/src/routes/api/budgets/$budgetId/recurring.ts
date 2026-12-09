import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { recurringMonthParams } from "@/lib/contracts/recurring";
import { BudgetLoadService } from "@/lib/services/budget-load-service";
import { ledgerInput, ledgerResponse } from "@/lib/services/payee-service";

const loadService = new BudgetLoadService(db);

/** One month of Scheduled Transaction occurrences for the Recurring page. */
export const Route = createFileRoute("/api/budgets/$budgetId/recurring")({
	server: {
		handlers: {
			GET: async ({ request, params: { budgetId } }) => {
				await requireBudgetAccess(request, budgetId);
				const url = new URL(request.url);
				return ledgerResponse(() => {
					const { month } = ledgerInput(recurringMonthParams, {
						month: url.searchParams.get("month"),
					});
					return loadService.loadRecurringMonth(budgetId, month);
				});
			},
		},
	},
});

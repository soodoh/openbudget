import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { BudgetLoadService } from "@/lib/services/budget-load-service";
import { ledgerResponse } from "@/lib/services/payee-service";

const loadService = new BudgetLoadService(db);

/** Detected Recurring candidates: local cadence detection over the ledger. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/recurring/detected",
)({
	server: {
		handlers: {
			GET: async ({ request, params: { budgetId } }) => {
				await requireBudgetAccess(request, budgetId);
				return ledgerResponse(() =>
					loadService.loadDetectedRecurring(budgetId),
				);
			},
		},
	},
});

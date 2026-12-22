import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { GoalService } from "@/lib/services/goal-service";
import { ledgerResponse } from "@/lib/services/payee-service";

const service = new GoalService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/goals/allocations/$accountId/trim",
)({
	server: {
		handlers: {
			POST: ({ request, params: { budgetId, accountId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					return service.trimToFit(budgetId, accountId, budgetRole);
				}),
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { SetLiabilityTrackingInput } from "@/lib/contracts/goals";
import { GoalService } from "@/lib/services/goal-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const service = new GoalService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/goals/$goalId/liabilities/$accountId/tracking",
)({
	server: {
		handlers: {
			PUT: ({ request, params: { budgetId, goalId, accountId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					return service.setLiabilityTracking(
						budgetId,
						goalId,
						accountId,
						(await readLedgerJson(request)) as SetLiabilityTrackingInput,
						budgetRole,
					);
				}),
		},
	},
});

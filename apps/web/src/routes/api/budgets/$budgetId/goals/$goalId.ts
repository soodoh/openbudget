import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
import type { UpdateGoalInput } from "@/lib/contracts/goals";
import { GoalService } from "@/lib/services/goal-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const service = new GoalService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/goals/$goalId")({
	server: {
		handlers: {
			GET: ({ request, params: { budgetId, goalId } }) =>
				ledgerResponse(async () => {
					await requireCaughtUpBudget(request, budgetId);
					return service.load(budgetId, goalId);
				}),
			PATCH: ({ request, params: { budgetId, goalId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					return service.update(
						budgetId,
						goalId,
						(await readLedgerJson(request)) as UpdateGoalInput,
						budgetRole,
					);
				}),
			DELETE: ({ request, params: { budgetId, goalId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					return service.delete(budgetId, goalId, budgetRole);
				}),
		},
	},
});

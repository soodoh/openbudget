import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { UpdateGoalInput } from "@/lib/contracts/goals";
import { BudgetLoadService } from "@/lib/services/budget-load-service";
import { GoalService } from "@/lib/services/goal-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const service = new GoalService(db);
const loadService = new BudgetLoadService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/goals/$goalId")({
	server: {
		handlers: {
			GET: ({ request, params: { budgetId, goalId } }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, budgetId);
					return loadService.loadGoal(budgetId, goalId);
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

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import {
	type CreateSaveUpGoalInput,
	listGoalsQuery,
} from "@/lib/contracts/goals";
import { BudgetLoadService } from "@/lib/services/budget-load-service";
import { GoalService } from "@/lib/services/goal-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const service = new GoalService(db);
const loadService = new BudgetLoadService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/goals/")({
	server: {
		handlers: {
			GET: ({ request, params: { budgetId } }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, budgetId);
					const url = new URL(request.url);
					const query = ledgerInput(listGoalsQuery, {
						includeArchived:
							url.searchParams.get("includeArchived") ?? undefined,
					});
					return loadService.loadGoals(budgetId, {
						includeArchived: query.includeArchived !== "false",
					});
				}),
			POST: ({ request, params: { budgetId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					return service.create(
						budgetId,
						(await readLedgerJson(request)) as CreateSaveUpGoalInput,
						budgetRole,
					);
				}, 201),
		},
	},
});

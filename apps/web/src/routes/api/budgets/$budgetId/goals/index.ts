import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
import { type CreateGoalInput, listGoalsQuery } from "@/lib/contracts/goals";
import { GoalService } from "@/lib/services/goal-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const service = new GoalService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/goals/")({
	server: {
		handlers: {
			GET: ({ request, params: { budgetId } }) =>
				ledgerResponse(async () => {
					await requireCaughtUpBudget(request, budgetId);
					const url = new URL(request.url);
					const query = ledgerInput(listGoalsQuery, {
						includeArchived:
							url.searchParams.get("includeArchived") ?? undefined,
					});
					return service.loadAll(budgetId, {
						includeArchived: query.includeArchived !== "false",
					});
				}),
			POST: ({ request, params: { budgetId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					return service.create(
						budgetId,
						(await readLedgerJson(request)) as CreateGoalInput,
						budgetRole,
					);
				}, 201),
		},
	},
});

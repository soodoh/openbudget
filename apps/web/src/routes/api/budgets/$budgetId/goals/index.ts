import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { CreateSaveUpGoalInput } from "@/lib/contracts/goals";
import { GoalService } from "@/lib/services/goal-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const service = new GoalService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/goals/")({
	server: {
		handlers: {
			GET: ({ request, params: { budgetId } }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, budgetId);
					const url = new URL(request.url);
					const includeArchived =
						url.searchParams.get("includeArchived") !== "false";
					return service.list(budgetId, { includeArchived });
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

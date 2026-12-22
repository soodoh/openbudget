import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { ReorderGoalsInput } from "@/lib/contracts/goals";
import { GoalService } from "@/lib/services/goal-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const service = new GoalService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/goals/reorder")({
	server: {
		handlers: {
			PUT: ({ request, params: { budgetId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					return service.reorder(
						budgetId,
						(await readLedgerJson(request)) as ReorderGoalsInput,
						budgetRole,
					);
				}),
		},
	},
});

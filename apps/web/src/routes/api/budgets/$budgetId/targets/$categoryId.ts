import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import type { UpsertTargetInput } from "../../../../../lib/contracts/planning";
import { TargetService } from "../../../../../lib/services/target-service";

const service = new TargetService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/targets/$categoryId",
)({
	server: {
		handlers: {
			PUT: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "editor");
				const body = (await request
					.json()
					.catch(() => null)) as UpsertTargetInput;
				try {
					return Response.json(
						service.upsert(params.budgetId, params.categoryId, body),
					);
				} catch (error) {
					if (error instanceof Response) return error;
					throw error;
				}
			},
			DELETE: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "editor");
				try {
					service.delete(params.budgetId, params.categoryId);
					return Response.json({ ok: true });
				} catch (error) {
					if (error instanceof Response) return error;
					throw error;
				}
			},
		},
	},
});

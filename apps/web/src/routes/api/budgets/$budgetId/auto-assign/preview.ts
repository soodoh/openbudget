import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import { AutoAssignService } from "../../../../../lib/services/auto-assign-service";

const service = new AutoAssignService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/auto-assign/preview",
)({
	server: {
		handlers: {
			POST: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "viewer");
				const input: unknown = await request.json().catch(() => null);
				try {
					return Response.json(service.preview(params.budgetId, input));
				} catch (error) {
					if (error instanceof Response) return error;
					throw error;
				}
			},
		},
	},
});

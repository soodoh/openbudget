import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import { TargetService } from "../../../../../lib/services/target-service";

const service = new TargetService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/targets/")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "viewer");
				return Response.json(service.list(params.budgetId));
			},
		},
	},
});

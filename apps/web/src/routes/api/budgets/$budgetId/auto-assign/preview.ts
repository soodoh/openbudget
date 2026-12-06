import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import type { Month } from "../../../../../lib/contracts/common";
import type { AutoAssignStrategy } from "../../../../../lib/contracts/planning";
import { AutoAssignService } from "../../../../../lib/services/auto-assign-service";

const service = new AutoAssignService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/auto-assign/preview",
)({
	server: {
		handlers: {
			POST: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "viewer");
				const body = (await request.json().catch(() => null)) as {
					month: Month;
					strategy: AutoAssignStrategy;
					categoryIds?: string[];
				} | null;
				if (!body)
					return Response.json(
						{ error: "Invalid preview request" },
						{ status: 400 },
					);
				try {
					return Response.json(
						service.preview(
							params.budgetId,
							body.month,
							body.strategy,
							body.categoryIds,
						),
					);
				} catch (error) {
					if (error instanceof Response) return error;
					throw error;
				}
			},
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import { autoAssignPreviewInput } from "../../../../../lib/contracts/planning";
import { AutoAssignService } from "../../../../../lib/services/auto-assign-service";

const service = new AutoAssignService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/auto-assign/preview",
)({
	server: {
		handlers: {
			POST: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "viewer");
				const parsed = autoAssignPreviewInput.safeParse(
					await request.json().catch(() => null),
				);
				if (!parsed.success)
					return Response.json(
						{ error: "Invalid preview request" },
						{ status: 400 },
					);
				const { month, strategy, categoryIds, limitToReadyToAssign } =
					parsed.data;
				try {
					return Response.json(
						service.preview(params.budgetId, month, strategy, categoryIds, {
							limitToReadyToAssign,
						}),
					);
				} catch (error) {
					if (error instanceof Response) return error;
					throw error;
				}
			},
		},
	},
});

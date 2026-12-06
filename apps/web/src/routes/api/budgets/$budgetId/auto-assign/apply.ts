import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import { autoAssignApplyInput } from "../../../../../lib/contracts/planning";
import { AutoAssignService } from "../../../../../lib/services/auto-assign-service";
import { ledgerResponse } from "../../../../../lib/services/payee-service";

const service = new AutoAssignService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/auto-assign/apply",
)({
	server: {
		handlers: {
			POST: async ({ request, params }) => {
				const { user } = await requireBudgetAccess(
					request,
					params.budgetId,
					"editor",
				);
				const body: unknown = await request.json().catch(() => null);
				const input = autoAssignApplyInput.safeParse(body);
				if (!input.success)
					return Response.json(
						{
							error: body
								? "Invalid assignment changes"
								: "Invalid apply request",
						},
						{ status: 400 },
					);
				return ledgerResponse(() => {
					service.apply(
						params.budgetId,
						input.data.month,
						input.data.changes,
						user.id,
						input.data.strategy,
					);
					return { ok: true };
				});
			},
		},
	},
});

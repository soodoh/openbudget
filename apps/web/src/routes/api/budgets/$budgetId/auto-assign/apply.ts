import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import type { AutoAssignApplyInput } from "../../../../../lib/contracts/planning";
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
				const body = (await request
					.json()
					.catch(() => null)) as AutoAssignApplyInput | null;
				if (!body)
					return Response.json(
						{ error: "Invalid apply request" },
						{ status: 400 },
					);
				return ledgerResponse(() => {
					service.apply(
						params.budgetId,
						body.month,
						body.changes,
						user.id,
						body.strategy,
					);
					return { ok: true };
				});
			},
		},
	},
});

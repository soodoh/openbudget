import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import type { CreateScheduledInput } from "../../../../../lib/contracts/planning";
import { ScheduledTransactionService } from "../../../../../lib/services/scheduled-transaction-service";

const service = new ScheduledTransactionService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/scheduled-transactions/",
)({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "viewer");
				return Response.json(service.list(params.budgetId));
			},
			POST: async ({ request, params }) => {
				const access = await requireBudgetAccess(
					request,
					params.budgetId,
					"editor",
				);
				const body = (await request
					.json()
					.catch(() => null)) as CreateScheduledInput;
				return Response.json(
					service.create(params.budgetId, body, access.budgetRole),
					{
						status: 201,
					},
				);
			},
		},
	},
});

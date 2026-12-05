import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import type { CreateScheduledInput } from "../../../../../lib/contracts/planning";
import { ledgerResponse } from "../../../../../lib/services/payee-service";
import { ScheduledTransactionService } from "../../../../../lib/services/scheduled-transaction-service";

const service = new ScheduledTransactionService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/scheduled-transactions/",
)({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					service.catchUp(params.budgetId);
					return service.list(params.budgetId);
				}),
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					const body = (await request
						.json()
						.catch(() => null)) as CreateScheduledInput;
					return service.create(params.budgetId, body, access.budgetRole);
				}, 201),
		},
	},
});

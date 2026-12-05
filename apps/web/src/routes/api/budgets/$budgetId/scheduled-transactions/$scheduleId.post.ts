import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import { ledgerResponse } from "../../../../../lib/services/payee-service";
import { ScheduledTransactionService } from "../../../../../lib/services/scheduled-transaction-service";

const service = new ScheduledTransactionService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/scheduled-transactions/$scheduleId/post",
)({
	server: {
		handlers: {
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					return service.postOccurrence(
						params.budgetId,
						params.scheduleId,
						access.budgetRole,
					);
				}),
		},
	},
});

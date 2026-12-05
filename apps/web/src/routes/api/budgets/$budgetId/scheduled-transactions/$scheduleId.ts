import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import type { UpdateScheduledInput } from "../../../../../lib/contracts/planning";
import { ledgerResponse } from "../../../../../lib/services/payee-service";
import { ScheduledTransactionService } from "../../../../../lib/services/scheduled-transaction-service";

const service = new ScheduledTransactionService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/scheduled-transactions/$scheduleId",
)({
	server: {
		handlers: {
			PATCH: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					const body = (await request
						.json()
						.catch(() => null)) as UpdateScheduledInput;
					return service.update(
						params.budgetId,
						params.scheduleId,
						body,
						access.budgetRole,
					);
				}),
			DELETE: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					service.delete(params.budgetId, params.scheduleId, access.budgetRole);
					return { ok: true };
				}),
		},
	},
});

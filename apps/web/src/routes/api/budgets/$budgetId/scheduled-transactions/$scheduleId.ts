import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import { updateScheduledInput } from "../../../../../lib/contracts/planning";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "../../../../../lib/services/payee-service";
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
					const body = ledgerInput(
						updateScheduledInput,
						await readLedgerJson(request),
					);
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

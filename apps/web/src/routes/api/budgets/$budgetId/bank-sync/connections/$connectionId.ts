import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import {
	BankConnectionService,
	updateScheduleInput,
} from "@/lib/bank-sync/bank-connection-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const service = new BankConnectionService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/bank-sync/connections/$connectionId",
)({
	server: {
		handlers: {
			/** Owner only: change the sync frequency. */
			PATCH: ({ request, params: { budgetId, connectionId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					const input = ledgerInput(
						updateScheduleInput,
						await readLedgerJson(request),
					);
					return service.updateSchedule(
						budgetId,
						connectionId,
						budgetRole,
						input,
					);
				}),
			DELETE: ({ request, params: { budgetId, connectionId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					service.disconnect(budgetId, connectionId, budgetRole);
					return { ok: true };
				}),
		},
	},
});

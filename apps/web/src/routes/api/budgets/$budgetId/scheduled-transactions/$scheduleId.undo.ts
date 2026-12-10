import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import { scheduledOccurrenceInput } from "../../../../../lib/contracts/planning";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "../../../../../lib/services/payee-service";
import { ScheduledTransactionService } from "../../../../../lib/services/scheduled-transaction-service";

const service = new ScheduledTransactionService(db);

/** Undo skip / Unlink: delete one occurrence's Skip or Link (Recurring page). */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/scheduled-transactions/$scheduleId/undo",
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
					const { occurrenceDate } = ledgerInput(
						scheduledOccurrenceInput,
						await readLedgerJson(request),
					);
					return service.undoOccurrenceOverride(
						params.budgetId,
						params.scheduleId,
						occurrenceDate,
						access.budgetRole,
					);
				}),
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import { linkScheduledOccurrenceInput } from "../../../../../lib/contracts/recurring";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "../../../../../lib/services/payee-service";
import { ScheduledTransactionService } from "../../../../../lib/services/scheduled-transaction-service";

const service = new ScheduledTransactionService(db);

/** Link an existing ledger transaction to one occurrence (Recurring page). */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/scheduled-transactions/$scheduleId/link",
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
					const { occurrenceDate, transactionId } = ledgerInput(
						linkScheduledOccurrenceInput,
						await readLedgerJson(request),
					);
					return service.linkOccurrence(
						params.budgetId,
						params.scheduleId,
						occurrenceDate,
						transactionId,
						access.budgetRole,
					);
				}),
		},
	},
});

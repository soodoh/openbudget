import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import { scheduledOccurrenceInput } from "../../../../../lib/contracts/planning";
import {
	ledgerInput,
	ledgerResponse,
} from "../../../../../lib/services/payee-service";
import { ScheduledTransactionService } from "../../../../../lib/services/scheduled-transaction-service";

const service = new ScheduledTransactionService(db);

/** The transactions an Editor may Link to one occurrence. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/scheduled-transactions/$scheduleId/link-candidates",
)({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					const { occurrenceDate } = ledgerInput(scheduledOccurrenceInput, {
						occurrenceDate: new URL(request.url).searchParams.get(
							"occurrenceDate",
						),
					});
					return service.linkCandidates(
						params.budgetId,
						params.scheduleId,
						occurrenceDate,
						access.budgetRole,
					);
				}),
		},
	},
});

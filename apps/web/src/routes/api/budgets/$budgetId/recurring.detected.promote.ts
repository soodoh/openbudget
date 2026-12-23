import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { promoteDetectedRecurringInput } from "@/lib/contracts/recurring";
import { DetectedRecurringService } from "@/lib/services/detected-recurring-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const service = new DetectedRecurringService(db);

/** Add a Detected Recurring candidate to Recurring as a Scheduled Transaction. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/recurring/detected/promote",
)({
	server: {
		handlers: {
			POST: ({ request, params: { budgetId } }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(request, budgetId, "editor");
					const input = ledgerInput(
						promoteDetectedRecurringInput,
						await readLedgerJson(request),
					);
					return service.promote(
						budgetId,
						input,
						access.budgetRole,
						access.user.id,
					);
				}, 201),
		},
	},
});

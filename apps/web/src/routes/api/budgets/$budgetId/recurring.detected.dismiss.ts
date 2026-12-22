import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { dismissDetectedRecurringInput } from "@/lib/contracts/recurring";
import { DetectedRecurringService } from "@/lib/services/detected-recurring-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const service = new DetectedRecurringService(db);

/** Dismiss a Detected Recurring candidate's pattern for good. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/recurring/detected/dismiss",
)({
	server: {
		handlers: {
			POST: ({ request, params: { budgetId } }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(request, budgetId, "editor");
					const input = ledgerInput(
						dismissDetectedRecurringInput,
						await readLedgerJson(request),
					);
					return service.dismiss(
						budgetId,
						input,
						access.budgetRole,
						access.user.id,
					);
				}),
		},
	},
});

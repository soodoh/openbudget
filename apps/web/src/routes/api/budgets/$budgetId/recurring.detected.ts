import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
import { ledgerResponse } from "@/lib/services/payee-service";
import { RecurringDetectionService } from "@/lib/services/recurring-detection-service";

const service = new RecurringDetectionService(db);

/** Detected Recurring candidates: local cadence detection over the ledger. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/recurring/detected",
)({
	server: {
		handlers: {
			GET: async ({ request, params: { budgetId } }) => {
				await requireCaughtUpBudget(request, budgetId);
				return ledgerResponse(() => service.detect(budgetId));
			},
		},
	},
});

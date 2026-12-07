import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { resetRolloverInput } from "@/lib/contracts/forecast";
import { ForecastRolloverAdjustmentService } from "@/lib/services/forecast-rollover-adjustments";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const adjustments = new ForecastRolloverAdjustmentService(db);

/**
 * Reset Rollover: from a month, sets a target's prior Rollover to $0 or a
 * signed balance. Rollover must be active in that month.
 */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/forecast/rollover/reset",
)({
	server: {
		handlers: {
			POST: async ({ request, params: { budgetId } }) => {
				const { budgetRole } = await requireBudgetAccess(request, budgetId);
				return ledgerResponse(async () => {
					const input = ledgerInput(
						resetRolloverInput,
						await readLedgerJson(request),
					);
					return adjustments.resetRollover(budgetId, input, budgetRole);
				});
			},
		},
	},
});

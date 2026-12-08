import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { moveRolloverInput } from "@/lib/contracts/forecast";
import { ForecastRolloverAdjustmentService } from "@/lib/services/forecast-rollover-adjustments";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const adjustments = new ForecastRolloverAdjustmentService(db);

/**
 * Move Rollover: moves a signed amount in a month from one Rollover target's
 * Remaining to another's. Both targets need Rollover active in that month.
 */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/forecast/rollover/move",
)({
	server: {
		handlers: {
			POST: async ({ request, params: { budgetId } }) => {
				const { budgetRole } = await requireBudgetAccess(request, budgetId);
				return ledgerResponse(async () => {
					const input = ledgerInput(
						moveRolloverInput,
						await readLedgerJson(request),
					);
					return adjustments.moveRollover(budgetId, input, budgetRole);
				});
			},
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { setRolloverInput } from "@/lib/contracts/forecast";
import { ForecastRolloverService } from "@/lib/services/forecast-rollover-settings";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const rollover = new ForecastRolloverService(db);

/**
 * Turns signed Rollover on from a month, or off from a month, for an expense
 * Category, an expense Category Group, or the Flex Budget.
 */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/forecast/rollover",
)({
	server: {
		handlers: {
			PUT: async ({ request, params: { budgetId } }) => {
				const { budgetRole } = await requireBudgetAccess(request, budgetId);
				return ledgerResponse(async () => {
					const input = ledgerInput(
						setRolloverInput,
						await readLedgerJson(request),
					);
					return rollover.setRollover(budgetId, input, budgetRole);
				});
			},
		},
	},
});

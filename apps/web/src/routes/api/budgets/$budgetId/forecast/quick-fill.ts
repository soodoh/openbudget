import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { forecastQuickFillInput } from "@/lib/contracts/forecast";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const planning = new ForecastPlanningService(db);

/** Fills Planned from a Quick-Fill source and saves every row atomically. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/forecast/quick-fill",
)({
	server: {
		handlers: {
			POST: async ({ request, params: { budgetId } }) => {
				const { budgetRole } = await requireBudgetAccess(request, budgetId);
				return ledgerResponse(async () => {
					const input = ledgerInput(
						forecastQuickFillInput,
						await readLedgerJson(request),
					);
					return planning.quickFill(budgetId, input, budgetRole);
				});
			},
		},
	},
});

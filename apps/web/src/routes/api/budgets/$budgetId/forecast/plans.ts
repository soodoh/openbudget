import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { setForecastPlannedInput } from "@/lib/contracts/forecast";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const planning = new ForecastPlanningService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/forecast/plans")({
	server: {
		handlers: {
			PUT: async ({ request, params: { budgetId } }) => {
				const { budgetRole } = await requireBudgetAccess(request, budgetId);
				return ledgerResponse(async () => {
					const input = ledgerInput(
						setForecastPlannedInput,
						await readLedgerJson(request),
					);
					return planning.setPlanned(budgetId, input, budgetRole);
				});
			},
		},
	},
});

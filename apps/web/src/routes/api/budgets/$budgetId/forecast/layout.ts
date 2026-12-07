import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { setForecastLayoutInput } from "@/lib/contracts/forecast";
import { ForecastSettingsService } from "@/lib/services/forecast-settings-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const settings = new ForecastSettingsService(db);

/** Switches the Forecast Layout in place. */
export const Route = createFileRoute("/api/budgets/$budgetId/forecast/layout")({
	server: {
		handlers: {
			PUT: async ({ request, params: { budgetId } }) => {
				const { budgetRole } = await requireBudgetAccess(request, budgetId);
				return ledgerResponse(async () => {
					const input = ledgerInput(
						setForecastLayoutInput,
						await readLedgerJson(request),
					);
					return settings.setLayout(budgetId, input, budgetRole);
				});
			},
		},
	},
});

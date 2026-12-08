import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { setBudgetingScopeInput } from "@/lib/contracts/forecast";
import { ForecastSettingsService } from "@/lib/services/forecast-settings-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const settings = new ForecastSettingsService(db);

/** Switches an expense Category Group between By Category and By Group. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/forecast/budgeting-scope",
)({
	server: {
		handlers: {
			PUT: async ({ request, params: { budgetId } }) => {
				const { budgetRole } = await requireBudgetAccess(request, budgetId);
				return ledgerResponse(async () => {
					const input = ledgerInput(
						setBudgetingScopeInput,
						await readLedgerJson(request),
					);
					return settings.setBudgetingScope(budgetId, input, budgetRole);
				});
			},
		},
	},
});

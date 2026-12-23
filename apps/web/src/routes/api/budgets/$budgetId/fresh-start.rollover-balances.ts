import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
import { forecastMonthParams } from "@/lib/contracts/forecast";
import { readRolloverStartingBalances } from "@/lib/services/forecast-fresh-start";
import { ledgerInput, ledgerResponse } from "@/lib/services/payee-service";

/**
 * Every Rollover a Forecast → Forecast Fresh Start starting in `month` carries
 * over, with its current balance, read before the Owner confirms it.
 */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/fresh-start/rollover-balances",
)({
	server: {
		handlers: {
			GET: async ({ request, params: { budgetId } }) => {
				const { budgetRole } = await requireCaughtUpBudget(
					request,
					budgetId,
					"owner",
				);
				const url = new URL(request.url);
				return ledgerResponse(() => {
					const { month } = ledgerInput(forecastMonthParams, {
						month: url.searchParams.get("month"),
					});
					return readRolloverStartingBalances(db, budgetId, month, budgetRole);
				});
			},
		},
	},
});

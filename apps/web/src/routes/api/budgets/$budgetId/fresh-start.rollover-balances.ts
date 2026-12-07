import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { isValidMonth } from "@/lib/contracts/common";
import { readRolloverStartingBalances } from "@/lib/services/forecast-fresh-start";
import { ledgerResponse, ServiceError } from "@/lib/services/payee-service";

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
				await requireBudgetAccess(request, budgetId, "owner");
				const month = new URL(request.url).searchParams.get("month");
				return ledgerResponse(() => {
					if (!month || !isValidMonth(month))
						throw new ServiceError(400, "A valid start month is required");
					return readRolloverStartingBalances(db, budgetId, month);
				});
			},
		},
	},
});

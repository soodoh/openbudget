import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { createPriceRefreshService } from "@/lib/market-data/price-refresh-runtime";
import { ledgerResponse } from "@/lib/services/payee-service";

const service = createPriceRefreshService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/market-data/refresh",
)({
	server: {
		handlers: {
			/** Refresh Prices: `429` with `Retry-After` within the cooldown. */
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"viewer",
					);
					return service.refreshNow(params.budgetId, access.budgetRole);
				}),
		},
	},
});

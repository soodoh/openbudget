import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { createMarketDataSettingsService } from "@/lib/market-data/settings-runtime";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const service = createMarketDataSettingsService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/market-data")({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"viewer",
					);
					return service.get(params.budgetId, access.budgetRole);
				}),
			PUT: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"viewer",
					);
					return service.updateFrankfurter(
						params.budgetId,
						await readLedgerJson(request),
						access.budgetRole,
					);
				}),
		},
	},
});

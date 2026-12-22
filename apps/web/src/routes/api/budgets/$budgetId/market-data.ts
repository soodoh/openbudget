import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { instanceFrankfurterBaseUrl } from "@/lib/market-data/fx-runtime";
import { MarketDataSettingsService } from "@/lib/services/market-data-settings-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const service = new MarketDataSettingsService(db, {
	instanceFrankfurterBaseUrl,
});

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

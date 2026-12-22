import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { createMarketDataSettingsService } from "@/lib/market-data/settings-runtime";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const service = createMarketDataSettingsService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/market-data/providers/$provider",
)({
	server: {
		handlers: {
			PUT: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"viewer",
					);
					return service.updateProvider(
						params.budgetId,
						params.provider,
						await readLedgerJson(request),
						access.budgetRole,
					);
				}),
			DELETE: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"viewer",
					);
					return service.removeProvider(
						params.budgetId,
						params.provider,
						access.budgetRole,
					);
				}),
		},
	},
});

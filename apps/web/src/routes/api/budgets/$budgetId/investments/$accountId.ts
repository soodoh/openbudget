import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
import type { UpdateInvestmentAccountSettingsInput } from "@/lib/contracts/investments";
import { InvestmentService } from "@/lib/services/investment-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const service = new InvestmentService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/investments/$accountId",
)({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireCaughtUpBudget(request, params.budgetId, "viewer");
					return service.getAccountDetail(params.budgetId, params.accountId);
				}),
			PATCH: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					return service.updateAccountSettings(
						params.budgetId,
						params.accountId,
						(await readLedgerJson(
							request,
						)) as UpdateInvestmentAccountSettingsInput,
						access.budgetRole,
					);
				}),
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { updateInvestmentAccountSettingsInputSchema } from "@/lib/contracts/investments";
import { InvestmentService } from "@/lib/services/investment-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const service = new InvestmentService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/investments/$accountId",
)({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					return service.getAccountDetail(params.budgetId, params.accountId);
				}),
			PATCH: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					const body = ledgerInput(
						updateInvestmentAccountSettingsInputSchema,
						await readLedgerJson(request),
					);
					return service.updateAccountSettings(
						params.budgetId,
						params.accountId,
						body,
						access.budgetRole,
					);
				}),
		},
	},
});

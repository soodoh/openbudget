import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { createHoldingInputSchema } from "@/lib/contracts/investments";
import { InvestmentService } from "@/lib/services/investment-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const service = new InvestmentService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/investments/$accountId/holdings",
)({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					return service.listHoldings(params.budgetId, params.accountId);
				}),
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					const body = ledgerInput(
						createHoldingInputSchema,
						await readLedgerJson(request),
					);
					return service.createHolding(
						params.budgetId,
						params.accountId,
						body,
						access.budgetRole,
					);
				}, 201),
		},
	},
});

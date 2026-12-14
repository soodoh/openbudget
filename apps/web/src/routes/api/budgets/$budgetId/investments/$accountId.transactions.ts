import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { CreateInvestmentTransactionInput } from "@/lib/contracts/investments";
import { InvestmentTransactionService } from "@/lib/services/investment-transaction-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const service = new InvestmentTransactionService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/investments/$accountId/transactions",
)({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					return service.list(params.budgetId, params.accountId);
				}),
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					return service.create(
						params.budgetId,
						params.accountId,
						(await readLedgerJson(request)) as CreateInvestmentTransactionInput,
						access.budgetRole,
					);
				}, 201),
		},
	},
});

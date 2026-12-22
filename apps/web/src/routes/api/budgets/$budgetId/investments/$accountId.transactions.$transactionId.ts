import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { InvestmentTransactionService } from "@/lib/services/investment-transaction-service";
import { ledgerResponse } from "@/lib/services/payee-service";

const service = new InvestmentTransactionService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/investments/$accountId/transactions/$transactionId",
)({
	server: {
		handlers: {
			DELETE: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					service.delete(
						params.budgetId,
						params.accountId,
						params.transactionId,
						access.budgetRole,
					);
					return { ok: true };
				}),
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { readFreshStartInvestmentAccounts } from "@/lib/services/fresh-start-accounts";
import { ledgerResponse } from "@/lib/services/payee-service";

/**
 * The open Investment Accounts a Fresh Start carries over, with what each
 * keeps, read before the Owner confirms it.
 */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/fresh-start/investment-accounts",
)({
	server: {
		handlers: {
			GET: async ({ request, params: { budgetId } }) => {
				const { budgetRole } = await requireBudgetAccess(request, budgetId);
				return ledgerResponse(() =>
					readFreshStartInvestmentAccounts(db, budgetId, budgetRole),
				);
			},
		},
	},
});

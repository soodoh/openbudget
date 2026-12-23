import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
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
				const { budgetRole, ledger } = await requireCaughtUpBudget(
					request,
					budgetId,
					"owner",
				);
				return ledgerResponse(() =>
					readFreshStartInvestmentAccounts(db, ledger, budgetRole),
				);
			},
		},
	},
});

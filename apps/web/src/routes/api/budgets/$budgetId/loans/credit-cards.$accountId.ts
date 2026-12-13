import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { UpdateCreditCardTermsInput } from "@/lib/contracts/loans";
import { LoanService } from "@/lib/services/loan-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const loanService = new LoanService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/loans/credit-cards/$accountId",
)({
	server: {
		handlers: {
			PATCH: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"viewer",
					);
					return loanService.updateCreditCardTerms(
						params.budgetId,
						params.accountId,
						(await readLedgerJson(request)) as UpdateCreditCardTermsInput,
						access.budgetRole,
					);
				}),
		},
	},
});

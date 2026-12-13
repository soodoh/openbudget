import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { UpdateLoanAccountInput } from "@/lib/contracts/loans";
import { LoanService } from "@/lib/services/loan-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const loanService = new LoanService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/loans/$accountId")(
	{
		server: {
			handlers: {
				PATCH: ({ request, params }) =>
					ledgerResponse(async () => {
						const access = await requireBudgetAccess(
							request,
							params.budgetId,
							"viewer",
						);
						return loanService.updateLoanAccount(
							params.budgetId,
							params.accountId,
							(await readLedgerJson(request)) as UpdateLoanAccountInput,
							access.budgetRole,
						);
					}),
			},
		},
	},
);

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { CreateLoanAccountInput } from "@/lib/contracts/loans";
import { BudgetLoadService } from "@/lib/services/budget-load-service";
import { LoanService } from "@/lib/services/loan-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const loanService = new LoanService(db);
const loadService = new BudgetLoadService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/loans/")({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					return loadService.loadLoans(params.budgetId);
				}),
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"viewer",
					);
					return loanService.createLoanAccount(
						params.budgetId,
						(await readLedgerJson(request)) as CreateLoanAccountInput,
						access.budgetRole,
					);
				}, 201),
		},
	},
});

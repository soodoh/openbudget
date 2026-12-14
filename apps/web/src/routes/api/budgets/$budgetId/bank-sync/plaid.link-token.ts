import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import {
	BankConnectionService,
	createPlaidLinkTokenInput,
} from "@/lib/bank-sync/bank-connection-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const service = new BankConnectionService(db);

/** Owner only: creates an initial Plaid Link token using BYO Plaid credentials. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/bank-sync/plaid/link-token",
)({
	server: {
		handlers: {
			POST: ({ request, params: { budgetId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					const input = ledgerInput(
						createPlaidLinkTokenInput,
						await readLedgerJson(request),
					);
					return service.createPlaidLinkToken(budgetId, budgetRole, input);
				}),
		},
	},
});

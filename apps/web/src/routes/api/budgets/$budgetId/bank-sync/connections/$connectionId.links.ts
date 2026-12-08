import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import {
	BankAccountLinkService,
	linkBankAccountsInput,
} from "@/lib/bank-sync/account-link-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const service = new BankAccountLinkService(db);

/** Owner only: maps external accounts and imports their history. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/bank-sync/connections/$connectionId/links",
)({
	server: {
		handlers: {
			POST: ({ request, params: { budgetId, connectionId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					const input = ledgerInput(
						linkBankAccountsInput,
						await readLedgerJson(request),
					);
					return service.link(budgetId, connectionId, budgetRole, input);
				}, 201),
		},
	},
});

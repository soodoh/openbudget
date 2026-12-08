import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import {
	BankAccountLinkService,
	updateBankAccountLinkInput,
} from "@/lib/bank-sync/account-link-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const service = new BankAccountLinkService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/bank-sync/connections/$connectionId/links/$linkId",
)({
	server: {
		handlers: {
			/** Owner only: change a linked account's Sync Mode. */
			PATCH: ({ request, params: { budgetId, connectionId, linkId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					const input = ledgerInput(
						updateBankAccountLinkInput,
						await readLedgerJson(request),
					);
					return service.setSyncMode(
						budgetId,
						connectionId,
						linkId,
						budgetRole,
						input,
					);
				}),
		},
	},
});

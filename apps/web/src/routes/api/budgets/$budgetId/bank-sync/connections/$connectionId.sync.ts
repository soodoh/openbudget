import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { BankAccountLinkService } from "@/lib/bank-sync/account-link-service";
import { ledgerResponse } from "@/lib/services/payee-service";

const service = new BankAccountLinkService(db);

/**
 * Sync Now (Owner or Editor) for every linked account. Answers 202 at once
 * while the sync runs in the background; 429 with `Retry-After` within the
 * cooldown.
 */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/bank-sync/connections/$connectionId/sync",
)({
	server: {
		handlers: {
			POST: ({ request, params: { budgetId, connectionId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					const { result } = await service.syncNow(
						budgetId,
						connectionId,
						budgetRole,
					);
					return result;
				}, 202),
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { PreviewTransactionRuleApplyInput } from "@/lib/contracts/transaction-rules";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";
import { TransactionRuleApplyService } from "@/lib/services/transaction-rule-apply-service";

const service = new TransactionRuleApplyService(db);

/** Counts for the retroactive apply dialog; saves nothing. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/rules/apply-preview",
)({
	server: {
		handlers: {
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					return service.preview(
						params.budgetId,
						(await readLedgerJson(request)) as PreviewTransactionRuleApplyInput,
						access.budgetRole,
					);
				}),
		},
	},
});

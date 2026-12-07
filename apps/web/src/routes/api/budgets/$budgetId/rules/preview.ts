import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { PreviewTransactionRuleInput } from "@/lib/contracts/transaction-rules";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";

const service = new TransactionRuleService(db);

/** The rule editor's live Before → After preview; saves nothing. */
export const Route = createFileRoute("/api/budgets/$budgetId/rules/preview")({
	server: {
		handlers: {
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					return service.preview(
						params.budgetId,
						(await readLedgerJson(request)) as PreviewTransactionRuleInput,
					);
				}),
		},
	},
});

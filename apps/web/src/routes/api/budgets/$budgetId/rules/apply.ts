import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { ApplyTransactionRulesInput } from "@/lib/contracts/transaction-rules";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";
import { TransactionRuleApplyService } from "@/lib/services/transaction-rule-apply-service";

const service = new TransactionRuleApplyService(db);

/** Applies Transaction Rules to existing rows and keeps the batch for Undo. */
export const Route = createFileRoute("/api/budgets/$budgetId/rules/apply")({
	server: {
		handlers: {
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					return service.apply(
						params.budgetId,
						(await readLedgerJson(request)) as ApplyTransactionRulesInput,
						access.budgetRole,
					);
				}),
		},
	},
});

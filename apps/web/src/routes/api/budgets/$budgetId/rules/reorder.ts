import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { ReorderTransactionRulesInput } from "@/lib/contracts/transaction-rules";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";

const service = new TransactionRuleService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/rules/reorder")({
	server: {
		handlers: {
			PUT: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					return service.reorder(
						params.budgetId,
						(await readLedgerJson(request)) as ReorderTransactionRulesInput,
						access.budgetRole,
					);
				}),
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { UpdateTransactionRuleInput } from "@/lib/contracts/transaction-rules";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";

const service = new TransactionRuleService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/rules/$ruleId")({
	server: {
		handlers: {
			PATCH: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					return service.update(
						params.budgetId,
						params.ruleId,
						(await readLedgerJson(request)) as UpdateTransactionRuleInput,
						access.budgetRole,
					);
				}),
			DELETE: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					return service.delete(
						params.budgetId,
						params.ruleId,
						access.budgetRole,
					);
				}),
		},
	},
});

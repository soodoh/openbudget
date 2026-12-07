import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { CreateTransactionRuleInput } from "@/lib/contracts/transaction-rules";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";

const service = new TransactionRuleService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/rules/")({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					return service.list(params.budgetId);
				}),
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					return service.create(
						params.budgetId,
						(await readLedgerJson(request)) as CreateTransactionRuleInput,
						access.budgetRole,
					);
				}, 201),
		},
	},
});

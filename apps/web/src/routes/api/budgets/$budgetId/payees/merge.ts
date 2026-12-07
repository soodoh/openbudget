import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { MergePayeesInput } from "@/lib/contracts/ledger";
import { PayeeMergeService } from "@/lib/services/payee-merge";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";
import { transactionRulePayeeMergeHooks } from "@/lib/services/transaction-rule-payee-merge";

const service = new PayeeMergeService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/payees/merge")({
	server: {
		handlers: {
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					return service.merge(
						params.budgetId,
						(await readLedgerJson(request)) as MergePayeesInput,
						access.budgetRole,
						transactionRulePayeeMergeHooks,
					);
				}),
		},
	},
});

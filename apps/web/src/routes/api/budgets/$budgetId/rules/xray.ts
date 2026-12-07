import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { TransactionXRayInput } from "@/lib/contracts/transaction-rules";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";

const service = new TransactionRuleService(db);

/** Transaction X-Ray: explains the cascade for one row; saves nothing. */
export const Route = createFileRoute("/api/budgets/$budgetId/rules/xray")({
	server: {
		handlers: {
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					return service.xray(
						params.budgetId,
						(await readLedgerJson(request)) as TransactionXRayInput,
					);
				}),
		},
	},
});

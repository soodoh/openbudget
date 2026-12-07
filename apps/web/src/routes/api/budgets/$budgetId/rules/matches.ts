import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { ledgerResponse } from "@/lib/services/payee-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";

const service = new TransactionRuleService(db);

/** Matches counts per rule: a dry run of the cascade over existing rows. */
export const Route = createFileRoute("/api/budgets/$budgetId/rules/matches")({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					return service.matchCounts(params.budgetId);
				}),
		},
	},
});

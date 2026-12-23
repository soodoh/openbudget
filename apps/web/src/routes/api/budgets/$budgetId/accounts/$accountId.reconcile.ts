import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
import type { ReconcileInput } from "@/lib/contracts/ledger";
import {
	ledgerResponse,
	readLedgerJson,
	ServiceError,
} from "@/lib/services/payee-service";
import { TransactionService } from "@/lib/services/transaction-service";

const service = new TransactionService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/accounts/$accountId/reconcile",
)({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireCaughtUpBudget(request, params.budgetId, "viewer");
					const query = new URL(request.url).searchParams;
					const asOfDate = query.get("asOfDate");
					const balance = query.get("statementBalance");
					if (!asOfDate || !balance || !/^-?\d+$/.test(balance)) {
						throw new ServiceError(
							400,
							"asOfDate and integer statementBalance are required",
						);
					}
					return service.reconcilePreview(
						params.budgetId,
						params.accountId,
						asOfDate,
						Number(balance),
					);
				}),
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "editor");
					const input = await readLedgerJson(request);
					if (!input || typeof input !== "object" || Array.isArray(input))
						throw new ServiceError(400, "Expected a reconciliation object");
					if ("accountId" in input && input.accountId !== params.accountId)
						throw new ServiceError(400, "accountId must match the route");
					return service.reconcile(params.budgetId, {
						...input,
						accountId: params.accountId,
					} as ReconcileInput);
				}),
		},
	},
});

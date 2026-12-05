import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { UpsertAccountBalanceSnapshotInput } from "@/lib/contracts/ledger";
import { AccountBalanceSnapshotService } from "@/lib/services/account-balance-snapshot-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const service = new AccountBalanceSnapshotService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/accounts/$accountId/snapshots",
)({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					return service.list(params.budgetId, params.accountId);
				}),
			PUT: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					return service.upsert(
						params.budgetId,
						params.accountId,
						(await readLedgerJson(
							request,
						)) as UpsertAccountBalanceSnapshotInput,
						access.budgetRole,
					);
				}),
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { AccountBalanceSnapshotService } from "@/lib/services/account-balance-snapshot-service";
import { ledgerResponse } from "@/lib/services/payee-service";

const service = new AccountBalanceSnapshotService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/accounts/$accountId/snapshots/$snapshotId",
)({
	server: {
		handlers: {
			DELETE: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					service.delete(
						params.budgetId,
						params.accountId,
						params.snapshotId,
						access.budgetRole,
					);
					return { ok: true };
				}),
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { ImportAccountBalanceSnapshotsCsvInput } from "@/lib/contracts/ledger";
import { AccountBalanceSnapshotService } from "@/lib/services/account-balance-snapshot-service";
import {
	ImportServiceError,
	readBoundedJsonObject,
} from "@/lib/services/import-service";
import { ledgerResponse, ServiceError } from "@/lib/services/payee-service";

const service = new AccountBalanceSnapshotService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/accounts/$accountId/snapshots/import",
)({
	server: {
		handlers: {
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					let body: Record<string, unknown>;
					try {
						body = await readBoundedJsonObject(request);
					} catch (error) {
						if (error instanceof ImportServiceError) {
							throw new ServiceError(
								error.status === 413 ? 413 : 400,
								error.message,
							);
						}
						throw error;
					}
					return service.importCsv(
						params.budgetId,
						params.accountId,
						body as unknown as ImportAccountBalanceSnapshotsCsvInput,
						access.budgetRole,
					);
				}),
		},
	},
});

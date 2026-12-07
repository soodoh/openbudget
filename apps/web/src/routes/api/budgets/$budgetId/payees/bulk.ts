import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { BulkPayeeInput } from "@/lib/contracts/ledger";
import {
	ledgerResponse,
	PayeeService,
	readLedgerJson,
} from "@/lib/services/payee-service";

const service = new PayeeService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/payees/bulk")({
	server: {
		handlers: {
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					return service.bulkAction(
						params.budgetId,
						(await readLedgerJson(request)) as BulkPayeeInput,
						access.budgetRole,
					);
				}),
		},
	},
});

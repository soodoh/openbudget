import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { CreateAccountInput } from "@/lib/contracts/ledger";
import { AccountService } from "@/lib/services/account-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const service = new AccountService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/accounts/")({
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
						(await readLedgerJson(request)) as CreateAccountInput,
						access.budgetRole,
					);
				}, 201),
		},
	},
});

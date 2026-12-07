import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import {
	ledgerResponse,
	PayeeService,
	readLedgerJson,
	type UpdatePayeeInput,
} from "@/lib/services/payee-service";

const service = new PayeeService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/payees/$payeeId")({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					return service.getById(params.budgetId, params.payeeId);
				}),
			PATCH: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					return service.update(
						params.budgetId,
						params.payeeId,
						(await readLedgerJson(request)) as UpdatePayeeInput,
						access.budgetRole,
					);
				}),
			DELETE: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					service.delete(params.budgetId, params.payeeId, access.budgetRole);
					return { ok: true };
				}),
		},
	},
});

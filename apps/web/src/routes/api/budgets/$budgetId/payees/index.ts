import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import {
	type CreatePayeeInput,
	ledgerResponse,
	PayeeService,
	readLedgerJson,
} from "@/lib/services/payee-service";

const service = new PayeeService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/payees/")({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					return service.list(
						params.budgetId,
						new URL(request.url).searchParams.get("search") ?? undefined,
					);
				}),
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "editor");
					return service.create(
						params.budgetId,
						(await readLedgerJson(request)) as CreatePayeeInput,
					);
				}, 201),
		},
	},
});

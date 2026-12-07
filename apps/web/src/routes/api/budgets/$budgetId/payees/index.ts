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
					const query = new URL(request.url).searchParams;
					// `include=references` serves the Settings > Payees catalog;
					// the plain list stays lean for Register autocomplete.
					if (query.get("include") === "references") {
						return service.listWithReferences(params.budgetId);
					}
					return service.list(
						params.budgetId,
						query.get("search") ?? undefined,
					);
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
						(await readLedgerJson(request)) as CreatePayeeInput,
						access.budgetRole,
					);
				}, 201),
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { CreateTagInput } from "@/lib/contracts/ledger";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";
import { TagService } from "@/lib/services/tag-service";

const service = new TagService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/tags/")({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					const includeArchivedParam = new URL(request.url).searchParams.get(
						"includeArchived",
					);
					const includeArchived = includeArchivedParam !== "false";
					return service.list(params.budgetId, { includeArchived });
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
						(await readLedgerJson(request)) as CreateTagInput,
						access.budgetRole,
					);
				}, 201),
		},
	},
});

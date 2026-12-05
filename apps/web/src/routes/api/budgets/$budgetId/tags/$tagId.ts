import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { UpdateTagInput } from "@/lib/contracts/ledger";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";
import { TagService } from "@/lib/services/tag-service";

const service = new TagService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/tags/$tagId")({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					return service.getById(params.budgetId, params.tagId);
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
						params.tagId,
						(await readLedgerJson(request)) as UpdateTagInput,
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
					const result = service.delete(
						params.budgetId,
						params.tagId,
						access.budgetRole,
					);
					return { ok: true, ...result };
				}),
		},
	},
});

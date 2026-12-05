import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { ReorderTagsInput } from "@/lib/contracts/ledger";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";
import { TagService } from "@/lib/services/tag-service";

const service = new TagService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/tags/reorder")({
	server: {
		handlers: {
			PUT: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					const body = (await readLedgerJson(
						request,
					)) as Partial<ReorderTagsInput>;
					return service.reorder(
						params.budgetId,
						body?.orderedIds as string[],
						access.budgetRole,
					);
				}),
		},
	},
});

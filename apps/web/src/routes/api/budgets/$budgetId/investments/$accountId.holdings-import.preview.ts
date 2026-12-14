import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { HoldingsCsvInput } from "@/lib/contracts/investments";
import { HoldingsCsvImportService } from "@/lib/services/holdings-csv-import-service";
import { readImportRequestJson } from "@/lib/services/import-service";
import { ledgerResponse } from "@/lib/services/payee-service";

const service = new HoldingsCsvImportService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/investments/$accountId/holdings-import/preview",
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
					return service.preview(
						params.budgetId,
						params.accountId,
						(await readImportRequestJson(request)) as HoldingsCsvInput,
						access.budgetRole,
					);
				}),
		},
	},
});

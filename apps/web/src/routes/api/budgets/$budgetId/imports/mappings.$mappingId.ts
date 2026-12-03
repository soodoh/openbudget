import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import {
	ImportService,
	ImportServiceError,
} from "@/lib/services/import-service";

const importService = new ImportService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/imports/mappings/$mappingId",
)({
	server: {
		handlers: {
			DELETE: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "editor");
				try {
					importService.deleteMapping(params.budgetId, params.mappingId);
					return Response.json({ ok: true });
				} catch (err) {
					if (err instanceof ImportServiceError) {
						return Response.json(
							{ error: err.message },
							{ status: err.status },
						);
					}
					throw err;
				}
			},
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { ImportColumnMap, ImportFileType } from "@/lib/contracts/planning";
import {
	ImportService,
	ImportServiceError,
	readBoundedJsonObject,
} from "@/lib/services/import-service";

const importService = new ImportService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/imports/mappings")(
	{
		server: {
			handlers: {
				GET: async ({ request, params }) => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					const mappings = importService.listMappings(params.budgetId);
					return Response.json(mappings);
				},
				POST: async ({ request, params }) => {
					await requireBudgetAccess(request, params.budgetId, "editor");
					let body: Record<string, unknown>;
					try {
						body = await readBoundedJsonObject(request);
					} catch (err) {
						if (err instanceof ImportServiceError) {
							return Response.json(
								{ error: err.message },
								{ status: err.status },
							);
						}
						throw err;
					}
					try {
						const mapping = importService.createMapping(params.budgetId, {
							name: typeof body.name === "string" ? body.name : "",
							fileType: body.fileType as ImportFileType,
							columnMap: body.columnMap as ImportColumnMap,
						});
						return Response.json(mapping, { status: 201 });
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
	},
);

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { ImportColumnMap, ImportFileType } from "@/lib/contracts/planning";
import {
	ImportService,
	ImportServiceError,
	MAX_IMPORT_REQUEST_BYTES,
	readBoundedJsonObject,
} from "@/lib/services/import-service";

const importService = new ImportService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/imports/preview")({
	server: {
		handlers: {
			POST: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "editor");
				let body: Record<string, unknown>;
				try {
					body = await readBoundedJsonObject(request, MAX_IMPORT_REQUEST_BYTES);
				} catch (err) {
					if (err instanceof ImportServiceError) {
						return Response.json(
							{ error: err.message },
							{ status: err.status },
						);
					}
					throw err;
				}
				if (
					typeof body.accountId !== "string" ||
					body.accountId.trim().length === 0
				) {
					return Response.json(
						{ error: "accountId is required" },
						{ status: 400 },
					);
				}
				try {
					const preview = importService.preview(params.budgetId, {
						accountId: body.accountId,
						fileType: body.fileType as ImportFileType,
						contents: body.contents as string,
						columnMap: body.columnMap as ImportColumnMap | undefined,
					});
					return Response.json(preview);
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

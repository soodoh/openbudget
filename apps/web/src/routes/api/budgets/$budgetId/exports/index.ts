import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import {
	ExportService,
	ExportServiceError,
} from "@/lib/services/export-service";

const exportService = new ExportService(db);

function sanitizeFilenamePart(value: string): string {
	return value.replace(/[^a-zA-Z0-9_-]/g, "_");
}

export const Route = createFileRoute("/api/budgets/$budgetId/exports/")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "viewer");
				const url = new URL(request.url);
				const format = url.searchParams.get("format");
				const month = url.searchParams.get("month") ?? undefined;
				const safeId = sanitizeFilenamePart(params.budgetId);

				try {
					if (format === "csv") {
						const csv = exportService.exportTransactionsCsv(params.budgetId);
						return new Response(csv, {
							status: 200,
							headers: {
								"Content-Type": "text/csv; charset=utf-8",
								"Content-Disposition": `attachment; filename="transactions-${safeId}.csv"`,
							},
						});
					}

					if (format === "assignments-csv") {
						const csv = exportService.exportAssignmentsCsv(
							params.budgetId,
							month,
						);
						const suffix = month ? `-${sanitizeFilenamePart(month)}` : "";
						return new Response(csv, {
							status: 200,
							headers: {
								"Content-Type": "text/csv; charset=utf-8",
								"Content-Disposition": `attachment; filename="assignments-${safeId}${suffix}.csv"`,
							},
						});
					}

					if (format === "json") {
						const snapshot = exportService.exportJson(params.budgetId);
						return new Response(JSON.stringify(snapshot, null, 2), {
							status: 200,
							headers: {
								"Content-Type": "application/json; charset=utf-8",
								"Content-Disposition": `attachment; filename="budget-${safeId}.json"`,
							},
						});
					}

					return Response.json(
						{
							error:
								"format query param must be one of: csv, assignments-csv, json",
						},
						{ status: 400 },
					);
				} catch (err) {
					if (err instanceof ExportServiceError) {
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

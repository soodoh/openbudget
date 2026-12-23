import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
import {
	exportFormatSchema,
	exportFormats,
	isCsvExport,
} from "@/lib/contracts/export";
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
				const { user } = await requireCaughtUpBudget(
					request,
					params.budgetId,
					"viewer",
				);
				const url = new URL(request.url);
				const format = exportFormatSchema.safeParse(
					url.searchParams.get("format"),
				);
				if (!format.success) {
					return Response.json(
						{
							error: `format query param must be one of: ${exportFormats.join(", ")}`,
						},
						{ status: 400 },
					);
				}
				const safeId = sanitizeFilenamePart(params.budgetId);

				try {
					if (isCsvExport(format.data)) {
						const isAssignmentExport = format.data === "assignments-csv";
						const month = url.searchParams.get("month") ?? undefined;
						const csv = isAssignmentExport
							? exportService.exportAssignmentsCsv(
									params.budgetId,
									user.id,
									month,
								)
							: exportService.exportTransactionsCsv(params.budgetId, user.id);
						const prefix = isAssignmentExport ? "assignments" : "transactions";
						const suffix =
							isAssignmentExport && month
								? `-${sanitizeFilenamePart(month)}`
								: "";
						return new Response(csv, {
							headers: {
								"Content-Type": "text/csv; charset=utf-8",
								"Content-Disposition": `attachment; filename="${prefix}-${safeId}${suffix}.csv"`,
								"Cache-Control": "no-store",
							},
						});
					}

					const backup = exportService.exportBackup(params.budgetId, user.id);
					return new Response(JSON.stringify(backup, null, 2), {
						headers: {
							"Content-Type": "application/json; charset=utf-8",
							"Content-Disposition": `attachment; filename="budget-${safeId}.json"`,
							"Cache-Control": "no-store",
						},
					});
				} catch (err) {
					if (err instanceof ExportServiceError) {
						return Response.json(
							{ error: err.message },
							{ status: err.status, headers: { "Cache-Control": "no-store" } },
						);
					}
					throw err;
				}
			},
		},
	},
});

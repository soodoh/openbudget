import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import {
	ExportService,
	ExportServiceError,
} from "@/lib/services/export-service";
import { UserSettingsService } from "@/lib/services/user-settings-service";

const exportService = new ExportService(db);
const userSettings = new UserSettingsService(db);

function sanitizeFilenamePart(value: string): string {
	return value.replace(/[^a-zA-Z0-9_-]/g, "_");
}

export const Route = createFileRoute("/api/budgets/$budgetId/exports/")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const { user } = await requireBudgetAccess(
					request,
					params.budgetId,
					"viewer",
				);
				const url = new URL(request.url);
				const format = url.searchParams.get("format");
				if (
					(format === "csv" || format === "assignments-csv") &&
					userSettings.getHideAmounts(user.id)
				) {
					return Response.json(
						{ error: "CSV exports are disabled while Hide Amounts is on." },
						{ status: 403, headers: { "Cache-Control": "no-store" } },
					);
				}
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
								"Cache-Control": "no-store",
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
								"Cache-Control": "no-store",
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

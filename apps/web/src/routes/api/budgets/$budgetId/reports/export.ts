import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
import { parseReportExportParams } from "@/lib/contracts/report-export";
import { parseReportGroupingParam } from "@/lib/contracts/report-grouping";
import { respondWithReport } from "@/lib/report-route";
import { ServiceError } from "@/lib/services/payee-service";
import { ReportExportService } from "@/lib/services/report-export-service";

const reportExportService = new ReportExportService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/reports/export")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const { user } = await requireCaughtUpBudget(
					request,
					params.budgetId,
					"viewer",
				);
				return respondWithReport(
					request,
					(period, filters, searchParams) => {
						const options = parseReportExportParams(searchParams);
						if (!options.success) {
							throw new ServiceError(400, options.error.issues[0].message);
						}
						const grouping = parseReportGroupingParam(searchParams);
						if (!grouping) {
							throw new ServiceError(400, "Invalid report grouping");
						}
						return reportExportService.export(params.budgetId, user.id, {
							...options.data,
							period,
							filters,
							grouping,
						});
					},
					{
						authorize: () => reportExportService.requireExportsEnabled(user.id),
						send: ({ filename, contentType, body }) =>
							new Response(body, {
								headers: {
									"Content-Type": contentType,
									"Content-Disposition": `attachment; filename="${filename}"`,
									"Cache-Control": "no-store",
								},
							}),
					},
				);
			},
		},
	},
});

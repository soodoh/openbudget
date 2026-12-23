import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
import { readReportDrillDown, respondWithReport } from "@/lib/report-route";
import { ReportService } from "@/lib/services/report-service";

const reportService = new ReportService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/reports/drill-down",
)({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				await requireCaughtUpBudget(request, params.budgetId, "viewer");
				return respondWithReport(request, (period, filters, searchParams) =>
					reportService.getDrillDown(
						params.budgetId,
						period,
						filters,
						readReportDrillDown(searchParams),
					),
				);
			},
		},
	},
});

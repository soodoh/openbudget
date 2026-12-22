import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { readReportComparison, respondWithReport } from "@/lib/report-route";
import { ReportService } from "@/lib/services/report-service";

const reportService = new ReportService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/reports/spending-breakdown",
)({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "viewer");
				return respondWithReport(request, (period, filters, searchParams) =>
					reportService.getSpendingBreakdown(
						params.budgetId,
						period,
						filters,
						readReportComparison(searchParams),
					),
				);
			},
		},
	},
});

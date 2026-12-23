import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
import { parseCashFlowGroupingParam } from "@/lib/contracts/cash-flow";
import { readReportComparison, respondWithReport } from "@/lib/report-route";
import { ServiceError } from "@/lib/services/payee-service";
import { ReportService } from "@/lib/services/report-service";

const reportService = new ReportService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/reports/cash-flow",
)({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				await requireCaughtUpBudget(request, params.budgetId, "viewer");
				return respondWithReport(request, (period, filters, searchParams) => {
					const grouping = parseCashFlowGroupingParam(searchParams);
					if (!grouping) throw new ServiceError(400, "Invalid report grouping");
					return reportService.getCashFlow(
						params.budgetId,
						period,
						filters,
						grouping,
						readReportComparison(searchParams),
					);
				});
			},
		},
	},
});

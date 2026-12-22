import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { parseReportGroupingParam } from "@/lib/contracts/report-grouping";
import { readReportComparison, respondWithReport } from "@/lib/report-route";
import { ServiceError } from "@/lib/services/payee-service";
import { ReportService } from "@/lib/services/report-service";

const reportService = new ReportService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/reports/income-expense",
)({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "viewer");
				return respondWithReport(request, (period, filters, searchParams) => {
					const grouping = parseReportGroupingParam(searchParams);
					if (!grouping) throw new ServiceError(400, "Invalid report grouping");
					return reportService.getIncomeExpense(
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

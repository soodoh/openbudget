import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import {
	ReportService,
	ReportServiceError,
} from "@/lib/services/report-service";

const reportService = new ReportService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/reports/income-expense",
)({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "viewer");
				const url = new URL(request.url);
				const startMonth = url.searchParams.get("startMonth") ?? "";
				const endMonth = url.searchParams.get("endMonth") ?? "";

				try {
					const report = reportService.getIncomeExpense(
						params.budgetId,
						startMonth,
						endMonth,
					);
					return Response.json(report);
				} catch (err) {
					if (err instanceof ReportServiceError) {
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

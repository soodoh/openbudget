import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { createFxRateService } from "@/lib/market-data/fx-runtime";
import {
	ReportService,
	ReportServiceError,
} from "@/lib/services/report-service";

const reportService = new ReportService(db);
const fxRates = createFxRateService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/reports/net-worth",
)({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "viewer");
				await fxRates.refreshBudgetRates(params.budgetId);
				const url = new URL(request.url);
				const startMonth = url.searchParams.get("startMonth") ?? "";
				const endMonth = url.searchParams.get("endMonth") ?? "";

				try {
					const report = reportService.getNetWorth(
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

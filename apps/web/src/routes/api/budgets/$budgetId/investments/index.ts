import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
import { InvestmentService } from "@/lib/services/investment-service";
import { ledgerResponse } from "@/lib/services/payee-service";

const service = new InvestmentService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/investments/")({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireCaughtUpBudget(request, params.budgetId, "viewer");
					return service.getPortfolio(params.budgetId);
				}),
		},
	},
});

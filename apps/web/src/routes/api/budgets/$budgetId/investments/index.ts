import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { InvestmentService } from "@/lib/services/investment-service";
import { ledgerResponse } from "@/lib/services/payee-service";

const service = new InvestmentService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/investments/")({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					return service.getPortfolio(params.budgetId);
				}),
		},
	},
});

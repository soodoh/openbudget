import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { ledgerResponse } from "@/lib/services/payee-service";
import { RecentMovesService } from "@/lib/services/recent-moves-service";

const service = new RecentMovesService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/recent-moves")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const { user } = await requireBudgetAccess(request, params.budgetId);
				const categoryId = new URL(request.url).searchParams.get("categoryId");
				return ledgerResponse(() =>
					service.list(params.budgetId, user.id, categoryId ?? undefined),
				);
			},
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
import { ledgerResponse } from "@/lib/services/payee-service";
import { ReviewQueueService } from "@/lib/services/review-queue-service";

const service = new ReviewQueueService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/review-queue/summary",
)({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireCaughtUpBudget(
						request,
						params.budgetId,
						"viewer",
					);
					return service.summary(params.budgetId, access.user.id);
				}),
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { readFlexBucketSuggestions } from "@/lib/services/forecast-fresh-start";
import { ledgerResponse } from "@/lib/services/payee-service";

/**
 * The suggested Flex Bucket per expense Category for a Zero-Based → Forecast
 * Fresh Start, read before the Owner confirms it.
 */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/fresh-start/flex-bucket-suggestions",
)({
	server: {
		handlers: {
			GET: async ({ request, params: { budgetId } }) => {
				const { budgetRole } = await requireBudgetAccess(request, budgetId);
				return ledgerResponse(() =>
					readFlexBucketSuggestions(db, budgetId, budgetRole),
				);
			},
		},
	},
});

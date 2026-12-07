import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { setFlexBucketInput } from "@/lib/contracts/forecast";
import { ForecastSettingsService } from "@/lib/services/forecast-settings-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const settings = new ForecastSettingsService(db);

/** Moves an expense Category into a Flex Bucket. */
export const Route = createFileRoute(
	"/api/budgets/$budgetId/forecast/flex-buckets",
)({
	server: {
		handlers: {
			PUT: async ({ request, params: { budgetId } }) => {
				const { budgetRole } = await requireBudgetAccess(request, budgetId);
				return ledgerResponse(async () => {
					const input = ledgerInput(
						setFlexBucketInput,
						await readLedgerJson(request),
					);
					return settings.setFlexBucket(budgetId, input, budgetRole);
				});
			},
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import { requireCaughtUpBudget } from "../../../../../lib/caught-up-budget";
import { createScheduledInput } from "../../../../../lib/contracts/planning";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "../../../../../lib/services/payee-service";
import { ScheduledTransactionService } from "../../../../../lib/services/scheduled-transaction-service";

const service = new ScheduledTransactionService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/scheduled-transactions/",
)({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireCaughtUpBudget(request, params.budgetId, "viewer");
					return service.list(params.budgetId);
				}),
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					const body = ledgerInput(
						createScheduledInput,
						await readLedgerJson(request),
					);
					return service.create(params.budgetId, body, access.budgetRole);
				}, 201),
		},
	},
});

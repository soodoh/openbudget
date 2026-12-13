import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { updateHoldingInputSchema } from "@/lib/contracts/investments";
import { InvestmentService } from "@/lib/services/investment-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const service = new InvestmentService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/investments/$accountId/holdings/$holdingId",
)({
	server: {
		handlers: {
			PATCH: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					const body = ledgerInput(
						updateHoldingInputSchema,
						await readLedgerJson(request),
					);
					return service.updateHolding(
						params.budgetId,
						params.accountId,
						params.holdingId,
						body,
						access.budgetRole,
					);
				}),
			DELETE: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					service.deleteHolding(
						params.budgetId,
						params.accountId,
						params.holdingId,
						access.budgetRole,
					);
					return { ok: true };
				}),
		},
	},
});

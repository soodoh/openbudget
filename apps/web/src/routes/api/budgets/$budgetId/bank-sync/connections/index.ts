import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import {
	BankConnectionService,
	connectBankInput,
} from "@/lib/bank-sync/bank-connection-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const service = new BankConnectionService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/bank-sync/connections/",
)({
	server: {
		handlers: {
			POST: ({ request, params: { budgetId } }) =>
				ledgerResponse(async () => {
					const { budgetRole } = await requireBudgetAccess(request, budgetId);
					const input = ledgerInput(
						connectBankInput,
						await readLedgerJson(request),
					);
					return service.connect(budgetId, budgetRole, input);
				}, 201),
		},
	},
});

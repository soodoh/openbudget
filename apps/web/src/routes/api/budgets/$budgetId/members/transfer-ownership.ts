import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { transferOwnershipInput } from "@/lib/contracts/planning";
import { MemberService } from "@/lib/services/member-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const service = new MemberService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/members/transfer-ownership",
)({
	server: {
		handlers: {
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"owner",
					);
					const input = ledgerInput(
						transferOwnershipInput,
						await readLedgerJson(request),
					);
					service.transferOwnership(params.budgetId, access.user.id, input);
					return { ok: true };
				}),
		},
	},
});

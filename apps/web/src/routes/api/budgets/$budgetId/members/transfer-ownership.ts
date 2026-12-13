import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import type { TransferOwnershipInput } from "@/lib/contracts/planning";
import { MemberService } from "@/lib/services/member-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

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
					service.transferOwnership(
						params.budgetId,
						access.user.id,
						(await readLedgerJson(request)) as TransferOwnershipInput,
					);
					return { ok: true };
				}),
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { createInviteInput } from "@/lib/contracts/planning";
import { InviteService } from "@/lib/services/invite-service";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";

const service = new InviteService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/invites/")({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"owner",
					);
					return service.listPending(params.budgetId, access.budgetRole);
				}),
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"owner",
					);
					const input = ledgerInput(
						createInviteInput,
						await readLedgerJson(request),
					);
					return service.create(
						params.budgetId,
						access.user.id,
						access.budgetRole,
						input,
					);
				}, 201),
		},
	},
});

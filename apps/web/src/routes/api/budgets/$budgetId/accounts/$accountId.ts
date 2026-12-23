import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { withAttachmentCleanup } from "@/lib/attachments/storage-deletion";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { requireCaughtUpBudget } from "@/lib/caught-up-budget";
import type { UpdateAccountInput } from "@/lib/contracts/ledger";
import { AccountService } from "@/lib/services/account-service";
import { ledgerResponse, readLedgerJson } from "@/lib/services/payee-service";

const service = new AccountService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/accounts/$accountId",
)({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireCaughtUpBudget(request, params.budgetId, "viewer");
					return service.load(params.budgetId, params.accountId);
				}),
			PATCH: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					return service.update(
						params.budgetId,
						params.accountId,
						(await readLedgerJson(request)) as UpdateAccountInput,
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
					// Only accounts without transactions can be deleted today; the
					// cleanup keeps this path correct if that rule is ever relaxed.
					await withAttachmentCleanup(db, () =>
						service.delete(
							params.budgetId,
							params.accountId,
							access.budgetRole,
						),
					);
					return { ok: true };
				}),
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { setStarredAccountInput } from "@/lib/contracts/starred-accounts";
import {
	ledgerInput,
	ledgerResponse,
	readLedgerJson,
} from "@/lib/services/payee-service";
import { UserSettingsService } from "@/lib/services/user-settings-service";

const settings = new UserSettingsService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/starred-accounts")(
	{
		server: {
			handlers: {
				GET: async ({ request, params: { budgetId } }) => {
					const { user } = await requireBudgetAccess(request, budgetId);
					return Response.json(
						settings.listStarredAccountIds(user.id, budgetId),
						{
							headers: { "Cache-Control": "no-store" },
						},
					);
				},
				PUT: ({ request, params: { budgetId } }) =>
					ledgerResponse(async () => {
						const { user } = await requireBudgetAccess(request, budgetId);
						const input = ledgerInput(
							setStarredAccountInput,
							await readLedgerJson(request),
						);
						settings.setStarredAccount(user.id, budgetId, input);
						return { ok: true };
					}),
			},
		},
	},
);

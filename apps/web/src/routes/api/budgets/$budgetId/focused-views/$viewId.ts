import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { saveFocusedViewInput } from "@/lib/contracts/focused-views";
import { FocusedViewService } from "@/lib/services/focused-view-service";
import { ledgerResponse } from "@/lib/services/payee-service";

const views = new FocusedViewService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/focused-views/$viewId",
)({
	server: {
		handlers: {
			PUT: async ({ request, params: { budgetId, viewId } }) => {
				const { budgetRole } = await requireBudgetAccess(request, budgetId);
				const input = saveFocusedViewInput.safeParse(
					await request.json().catch(() => null),
				);
				if (!input.success)
					return Response.json(
						{ error: "Invalid Focused View" },
						{ status: 400 },
					);
				return ledgerResponse(() => {
					views.update(budgetId, viewId, input.data, budgetRole);
					return { ok: true };
				});
			},
			DELETE: async ({ request, params: { budgetId, viewId } }) => {
				const { budgetRole } = await requireBudgetAccess(request, budgetId);
				return ledgerResponse(() => {
					views.delete(budgetId, viewId, budgetRole);
					return { ok: true };
				});
			},
		},
	},
});

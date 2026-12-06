import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import {
	reorderFocusedViewsInput,
	saveFocusedViewInput,
} from "@/lib/contracts/focused-views";
import { FocusedViewService } from "@/lib/services/focused-view-service";
import { ledgerResponse } from "@/lib/services/payee-service";

const views = new FocusedViewService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/focused-views/")({
	server: {
		handlers: {
			GET: async ({ request, params: { budgetId } }) => {
				await requireBudgetAccess(request, budgetId);
				return Response.json(views.list(budgetId));
			},
			POST: async ({ request, params: { budgetId } }) => {
				const { budgetRole } = await requireBudgetAccess(request, budgetId);
				const input = saveFocusedViewInput.safeParse(
					await request.json().catch(() => null),
				);
				if (!input.success)
					return Response.json(
						{ error: "Invalid Focused View" },
						{ status: 400 },
					);
				return ledgerResponse(
					() => views.create(budgetId, input.data, budgetRole),
					201,
				);
			},
			PUT: async ({ request, params: { budgetId } }) => {
				const { budgetRole } = await requireBudgetAccess(request, budgetId);
				const input = reorderFocusedViewsInput.safeParse(
					await request.json().catch(() => null),
				);
				if (!input.success)
					return Response.json(
						{ error: "Invalid Focused View order" },
						{ status: 400 },
					);
				return ledgerResponse(() => {
					views.reorder(budgetId, input.data.viewIds, budgetRole);
					return { ok: true };
				});
			},
		},
	},
});

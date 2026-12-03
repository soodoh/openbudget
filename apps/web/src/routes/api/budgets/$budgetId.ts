import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { db } from "../../../db";
import { requireBudgetAccess } from "../../../lib/auth-middleware";
import {
	BudgetService,
	BudgetServiceError,
} from "../../../lib/services/budget-service";

const budgetService = new BudgetService(db);

export const Route = createFileRoute("/api/budgets/$budgetId")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId);
				const budget = budgetService.getById(params.budgetId);
				if (!budget) {
					return Response.json({ error: "Not found" }, { status: 404 });
				}
				return Response.json(budget);
			},
			PATCH: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "editor");
				const input = z
					.object({
						name: z.string().trim().min(1).optional(),
						currency: z.string().optional(),
					})
					.safeParse(await request.json().catch(() => null));
				if (
					!input.success ||
					(input.data.name === undefined && input.data.currency === undefined)
				) {
					return Response.json(
						{ error: "A valid name or currency is required" },
						{ status: 400 },
					);
				}
				try {
					budgetService.update(params.budgetId, input.data);
					return Response.json(budgetService.getById(params.budgetId));
				} catch (error) {
					if (!(error instanceof BudgetServiceError)) throw error;
					return Response.json(
						{ error: error.message },
						{ status: error.status },
					);
				}
			},
			DELETE: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "owner");
				budgetService.delete(params.budgetId);
				return Response.json({ ok: true });
			},
		},
	},
});

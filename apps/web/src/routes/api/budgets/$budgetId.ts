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
				const access = await requireBudgetAccess(
					request,
					params.budgetId,
					"viewer",
				);
				const rawBody = await request.json().catch(() => null);
				const bodyObject =
					rawBody !== null &&
					typeof rawBody === "object" &&
					!Array.isArray(rawBody)
						? (rawBody as Record<string, unknown>)
						: null;
				if (
					bodyObject &&
					"mode" in bodyObject &&
					bodyObject.mode !== undefined
				) {
					try {
						budgetService.update(
							params.budgetId,
							{ mode: bodyObject.mode },
							access.budgetRole,
						);
					} catch (error) {
						if (!(error instanceof BudgetServiceError)) throw error;
						return Response.json(
							{ error: error.message },
							{ status: error.status },
						);
					}
				}
				if (access.budgetRole === "viewer") {
					return Response.json({ error: "Forbidden" }, { status: 403 });
				}
				if (
					bodyObject &&
					"timezone" in bodyObject &&
					bodyObject.timezone !== undefined &&
					access.budgetRole !== "owner"
				) {
					return Response.json(
						{ error: "Only budget owners can change the budget timezone" },
						{ status: 403 },
					);
				}
				const input = z
					.object({
						name: z.string().trim().min(1).optional(),
						currency: z.string().optional(),
						timezone: z.string().optional(),
					})
					.safeParse(rawBody);
				if (
					!input.success ||
					(input.data.name === undefined &&
						input.data.currency === undefined &&
						input.data.timezone === undefined)
				) {
					return Response.json(
						{ error: "A valid name, currency, or timezone is required" },
						{ status: 400 },
					);
				}
				try {
					budgetService.update(params.budgetId, input.data, access.budgetRole);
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

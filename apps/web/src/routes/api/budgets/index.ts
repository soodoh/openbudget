import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { db } from "../../../db";
import { requireSession } from "../../../lib/auth-middleware";
import { BUDGET_MODES } from "../../../lib/contracts/common";
import {
	BudgetService,
	BudgetServiceError,
} from "../../../lib/services/budget-service";

const budgetService = new BudgetService(db);

export const Route = createFileRoute("/api/budgets/")({
	server: {
		handlers: {
			GET: async ({ request }) => {
				const session = await requireSession(request);
				const budgets = budgetService.listForUser(session.user.id);
				return Response.json(budgets);
			},
			POST: async ({ request }) => {
				const session = await requireSession(request);
				const input = z
					.object({
						name: z.string().trim().min(1),
						currency: z.string().optional(),
						template: z.enum(["blank", "standard"]).optional(),
						mode: z.enum(BUDGET_MODES).optional(),
						timezone: z.string().optional(),
					})
					.safeParse(await request.json().catch(() => null));
				if (!input.success)
					return Response.json(
						{
							error:
								"Invalid budget name, currency, mode, timezone, or template",
						},
						{ status: 400 },
					);
				try {
					return Response.json(
						budgetService.create(session.user.id, input.data),
						{ status: 201 },
					);
				} catch (error) {
					if (!(error instanceof BudgetServiceError)) throw error;
					return Response.json(
						{ error: error.message },
						{ status: error.status },
					);
				}
			},
		},
	},
});

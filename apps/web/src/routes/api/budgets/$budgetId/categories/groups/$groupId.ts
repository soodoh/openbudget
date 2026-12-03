import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { db } from "../../../../../../db";
import { requireBudgetAccess } from "../../../../../../lib/auth-middleware";
import {
	CategoryService,
	CategoryServiceError,
} from "../../../../../../lib/services/category-service";

const categoryService = new CategoryService(db);
const inputSchema = z
	.object({
		name: z.string().trim().min(1).optional(),
		isHidden: z.boolean().optional(),
	})
	.refine((input) => Object.keys(input).length > 0);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/categories/groups/$groupId",
)({
	server: {
		handlers: {
			PATCH: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "editor");
				const input = inputSchema.safeParse(
					await request.json().catch(() => null),
				);
				if (!input.success)
					return Response.json(
						{ error: "Invalid category input" },
						{ status: 400 },
					);
				try {
					categoryService.updateGroup(
						params.budgetId,
						params.groupId,
						input.data,
					);
					return Response.json({ ok: true });
				} catch (error) {
					if (!(error instanceof CategoryServiceError)) throw error;
					return Response.json(
						{ error: error.message },
						{ status: error.status },
					);
				}
			},
			DELETE: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "editor");
				try {
					categoryService.deleteGroup(params.budgetId, params.groupId);
					return Response.json({ ok: true });
				} catch (error) {
					if (!(error instanceof CategoryServiceError)) throw error;
					return Response.json(
						{ error: error.message },
						{ status: error.status },
					);
				}
			},
		},
	},
});

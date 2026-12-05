import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import {
	CategoryService,
	CategoryServiceError,
} from "../../../../../lib/services/category-service";

const categoryService = new CategoryService(db);
const inputSchema = z
	.object({
		name: z.string().trim().min(1).optional(),
		notes: z.string().nullable().optional(),
		isHidden: z.boolean().optional(),
		linkedAccountId: z.string().min(1).nullable().optional(),
	})
	.refine((input) => Object.keys(input).length > 0);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/categories/$categoryId",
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
					categoryService.updateCategory(
						params.budgetId,
						params.categoryId,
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
				const reassignToCategoryId = new URL(request.url).searchParams.get(
					"reassignToCategoryId",
				);
				try {
					categoryService.deleteCategory(
						params.budgetId,
						params.categoryId,
						reassignToCategoryId ?? undefined,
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
		},
	},
});

import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { db } from "../../../../../../db";
import { requireBudgetAccess } from "../../../../../../lib/auth-middleware";
import {
	CategoryService,
	CategoryServiceError,
} from "../../../../../../lib/services/category-service";

const categoryService = new CategoryService(db);
const inputSchema = z.object({ orderedIds: z.array(z.string().min(1)) });

export const Route = createFileRoute(
	"/api/budgets/$budgetId/categories/groups/reorder",
)({
	server: {
		handlers: {
			PUT: async ({ request, params }) => {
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
					categoryService.reorderGroups(params.budgetId, input.data.orderedIds);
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

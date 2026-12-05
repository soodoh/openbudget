import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { db } from "../../../../../../db";
import { requireBudgetAccess } from "../../../../../../lib/auth-middleware";
import { CATEGORY_GROUP_KINDS } from "../../../../../../lib/contracts/common";
import {
	CategoryService,
	CategoryServiceError,
} from "../../../../../../lib/services/category-service";

const categoryService = new CategoryService(db);
const inputSchema = z.object({
	name: z.string().trim().min(1),
	kind: z.enum(CATEGORY_GROUP_KINDS).optional(),
});

export const Route = createFileRoute(
	"/api/budgets/$budgetId/categories/groups/",
)({
	server: {
		handlers: {
			POST: async ({ request, params }) => {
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
					return Response.json(
						categoryService.createGroup(params.budgetId, input.data),
						{ status: 201 },
					);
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

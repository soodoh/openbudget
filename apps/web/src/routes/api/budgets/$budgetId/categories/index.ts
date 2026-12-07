import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import { FLEX_BUCKETS } from "../../../../../lib/contracts/common";
import {
	CategoryService,
	CategoryServiceError,
} from "../../../../../lib/services/category-service";

const categoryService = new CategoryService(db);
const inputSchema = z.object({
	groupId: z.string().min(1),
	name: z.string().trim().min(1),
	linkedAccountId: z.string().min(1).nullable().optional(),
	flexBucket: z.enum(FLEX_BUCKETS).optional(),
});

export const Route = createFileRoute("/api/budgets/$budgetId/categories/")({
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
						categoryService.createCategory(
							params.budgetId,
							input.data.groupId,
							{
								name: input.data.name,
								linkedAccountId: input.data.linkedAccountId,
								flexBucket: input.data.flexBucket,
							},
						),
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

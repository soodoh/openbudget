import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { db } from "../../../../db";
import { requireBudgetAccess } from "../../../../lib/auth-middleware";
import { isValidMonth } from "../../../../lib/contracts/common";
import {
	BudgetGridError,
	BudgetGridService,
} from "../../../../lib/services/budget-grid-service";
import { CategoryServiceError } from "../../../../lib/services/category-service";
import { ServiceError } from "../../../../lib/services/payee-service";

const gridService = new BudgetGridService(db);
const inputSchema = z.object({
	month: z.string().refine(isValidMonth),
	changes: z.array(
		z.object({
			categoryId: z.string().min(1),
			before: z.int(),
			after: z.int(),
		}),
	),
});

export const Route = createFileRoute(
	"/api/budgets/$budgetId/grid/batch-assign",
)({
	server: {
		handlers: {
			POST: async ({ request, params }) => {
				const { user } = await requireBudgetAccess(
					request,
					params.budgetId,
					"editor",
				);
				const input = inputSchema.safeParse(
					await request.json().catch(() => null),
				);
				if (!input.success)
					return Response.json(
						{ error: "Invalid assignment batch" },
						{ status: 400 },
					);
				try {
					gridService.applyAssignmentBatch(
						params.budgetId,
						input.data,
						user.id,
					);
					return Response.json({ ok: true });
				} catch (error) {
					if (
						!(
							error instanceof BudgetGridError ||
							error instanceof CategoryServiceError ||
							error instanceof ServiceError
						)
					)
						throw error;
					return Response.json(
						{ error: error.message },
						{ status: error.status },
					);
				}
			},
		},
	},
});

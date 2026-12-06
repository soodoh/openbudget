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
	fromCategoryId: z.string().min(1).nullable(),
	toCategoryId: z.string().min(1).nullable(),
	month: z.string().refine(isValidMonth),
	amount: z.int().positive(),
});

export const Route = createFileRoute("/api/budgets/$budgetId/grid/move-money")({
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
						{
							error:
								"Both endpoints, a valid month, and a positive integer amount are required",
						},
						{ status: 400 },
					);
				try {
					gridService.moveMoney(params.budgetId, input.data, user.id);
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

import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { db } from "../../../../db";
import { requireBudgetAccess } from "../../../../lib/auth-middleware";
import { BUDGET_MODES, isValidMonth } from "../../../../lib/contracts/common";
import {
	freshStartFlexBucketsSchema,
	freshStartRolloverBalancesSchema,
} from "../../../../lib/contracts/forecast";
import {
	BudgetService,
	BudgetServiceError,
} from "../../../../lib/services/budget-service";

const budgetService = new BudgetService(db);
const freshStartInput = z.object({
	name: z.string().trim().min(1),
	month: z.string().refine(isValidMonth),
	mode: z.enum(BUDGET_MODES).optional(),
	flexBuckets: freshStartFlexBucketsSchema.optional(),
	rolloverStartingBalances: freshStartRolloverBalancesSchema.optional(),
	moveBankConnections: z.boolean().optional(),
	resetMemberAttribution: z.boolean().optional(),
});

export const Route = createFileRoute("/api/budgets/$budgetId/fresh-start")({
	server: {
		handlers: {
			POST: async ({ request, params }) => {
				const session = await requireBudgetAccess(
					request,
					params.budgetId,
					"owner",
				);
				const input = freshStartInput.safeParse(
					await request.json().catch(() => null),
				);
				if (!input.success)
					return Response.json(
						{ error: "Name and valid start month are required" },
						{ status: 400 },
					);
				try {
					return Response.json(
						budgetService.freshStart(
							session.user.id,
							params.budgetId,
							input.data,
						),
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

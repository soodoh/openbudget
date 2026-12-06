import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import { upsertTargetInput } from "../../../../../lib/contracts/planning";
import { CategoryServiceError } from "../../../../../lib/services/category-service";
import { ServiceError } from "../../../../../lib/services/payee-service";
import { TargetService } from "../../../../../lib/services/target-service";

const service = new TargetService(db);

function targetErrorResponse(error: unknown): Response {
	if (error instanceof ServiceError || error instanceof CategoryServiceError) {
		return Response.json({ error: error.message }, { status: error.status });
	}
	throw error;
}

export const Route = createFileRoute(
	"/api/budgets/$budgetId/targets/$categoryId",
)({
	server: {
		handlers: {
			PUT: async ({ request, params }) => {
				const { budgetRole } = await requireBudgetAccess(
					request,
					params.budgetId,
					"viewer",
				);
				const input = upsertTargetInput.safeParse(
					await request.json().catch(() => null),
				);
				if (!input.success)
					return Response.json({ error: "Invalid target" }, { status: 400 });
				try {
					return Response.json(
						service.upsert(
							params.budgetId,
							params.categoryId,
							input.data,
							budgetRole,
						),
					);
				} catch (error) {
					return targetErrorResponse(error);
				}
			},
			DELETE: async ({ request, params }) => {
				const { budgetRole } = await requireBudgetAccess(
					request,
					params.budgetId,
					"viewer",
				);
				try {
					service.delete(params.budgetId, params.categoryId, budgetRole);
					return Response.json({ ok: true });
				} catch (error) {
					return targetErrorResponse(error);
				}
			},
		},
	},
});

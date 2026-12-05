import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import type { AssignmentBatchInput } from "../../../../../lib/contracts/budget";
import { AutoAssignService } from "../../../../../lib/services/auto-assign-service";

const service = new AutoAssignService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/auto-assign/apply",
)({
	server: {
		handlers: {
			POST: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "editor");
				const body = (await request
					.json()
					.catch(() => null)) as AssignmentBatchInput | null;
				if (!body)
					return Response.json(
						{ error: "Invalid apply request" },
						{ status: 400 },
					);
				try {
					service.apply(params.budgetId, body.month, body.changes);
					return Response.json({ ok: true });
				} catch (error) {
					if (error instanceof Response) return error;
					throw error;
				}
			},
		},
	},
});

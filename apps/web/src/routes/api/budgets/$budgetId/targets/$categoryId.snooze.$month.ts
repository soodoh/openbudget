import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { targetSnoozeParams } from "@/lib/contracts/planning";
import { CategoryServiceError } from "@/lib/services/category-service";
import { ServiceError } from "@/lib/services/payee-service";
import { TargetService } from "@/lib/services/target-service";

const service = new TargetService(db);

async function setTargetSnooze(
	request: Request,
	{
		budgetId,
		categoryId,
		month,
	}: { budgetId: string; categoryId: string; month: string },
	snoozed: boolean,
): Promise<Response> {
	const { budgetRole } = await requireBudgetAccess(request, budgetId, "viewer");
	const input = targetSnoozeParams.safeParse({ month });
	if (!input.success)
		return Response.json({ error: "Invalid budget month" }, { status: 400 });
	try {
		service.setSnoozed(
			budgetId,
			categoryId,
			input.data.month,
			snoozed,
			budgetRole,
		);
		return Response.json({ ok: true });
	} catch (error) {
		if (
			!(error instanceof ServiceError || error instanceof CategoryServiceError)
		)
			throw error;
		return Response.json({ error: error.message }, { status: error.status });
	}
}

export const Route = createFileRoute(
	"/api/budgets/$budgetId/targets/$categoryId/snooze/$month",
)({
	server: {
		handlers: {
			PUT: ({ request, params }) => setTargetSnooze(request, params, true),
			DELETE: ({ request, params }) => setTargetSnooze(request, params, false),
		},
	},
});

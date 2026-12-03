import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import type { AddMemberInput } from "../../../../../lib/contracts/planning";
import { MemberService } from "../../../../../lib/services/member-service";

const service = new MemberService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/members/")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "viewer");
				return Response.json(service.list(params.budgetId));
			},
			POST: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "owner");
				const body = (await request.json().catch(() => null)) as AddMemberInput;
				return Response.json(service.addByEmail(params.budgetId, body), {
					status: 201,
				});
			},
		},
	},
});

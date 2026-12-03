import { createFileRoute } from "@tanstack/react-router";
import { db } from "../../../../../db";
import { requireBudgetAccess } from "../../../../../lib/auth-middleware";
import type { UpdateMemberRoleInput } from "../../../../../lib/contracts/planning";
import { MemberService } from "../../../../../lib/services/member-service";

const service = new MemberService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/members/$memberId",
)({
	server: {
		handlers: {
			PATCH: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "owner");
				const body = (await request
					.json()
					.catch(() => null)) as UpdateMemberRoleInput | null;
				if (!body)
					return Response.json(
						{ error: "Invalid member request" },
						{ status: 400 },
					);
				service.updateRole(params.budgetId, params.memberId, body.role);
				return Response.json({ ok: true });
			},
			DELETE: async ({ request, params }) => {
				await requireBudgetAccess(request, params.budgetId, "owner");
				service.remove(params.budgetId, params.memberId);
				return Response.json({ ok: true });
			},
		},
	},
});

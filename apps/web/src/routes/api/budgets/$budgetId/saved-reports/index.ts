import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import {
	reorderSavedReportsInput,
	saveReportInput,
} from "@/lib/contracts/saved-reports";
import { ledgerResponse } from "@/lib/services/payee-service";
import { SavedReportService } from "@/lib/services/saved-report-service";

const savedReports = new SavedReportService(db);

export const Route = createFileRoute("/api/budgets/$budgetId/saved-reports/")({
	server: {
		handlers: {
			GET: async ({ request, params: { budgetId } }) => {
				await requireBudgetAccess(request, budgetId);
				return Response.json(savedReports.list(budgetId));
			},
			POST: async ({ request, params: { budgetId } }) => {
				const { user, budgetRole } = await requireBudgetAccess(
					request,
					budgetId,
				);
				const input = saveReportInput.safeParse(
					await request.json().catch(() => null),
				);
				if (!input.success)
					return Response.json(
						{ error: "Invalid Saved Report" },
						{ status: 400 },
					);
				return ledgerResponse(
					() =>
						savedReports.create(budgetId, input.data, {
							userId: user.id,
							role: budgetRole,
						}),
					201,
				);
			},
			PUT: async ({ request, params: { budgetId } }) => {
				const { budgetRole } = await requireBudgetAccess(request, budgetId);
				const input = reorderSavedReportsInput.safeParse(
					await request.json().catch(() => null),
				);
				if (!input.success)
					return Response.json(
						{ error: "Invalid Saved Report order" },
						{ status: 400 },
					);
				return ledgerResponse(() => {
					savedReports.reorder(budgetId, input.data.reportIds, budgetRole);
					return { ok: true };
				});
			},
		},
	},
});

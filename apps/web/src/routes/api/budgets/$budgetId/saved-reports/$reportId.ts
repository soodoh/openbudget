import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { updateSavedReportInput } from "@/lib/contracts/saved-reports";
import { ledgerResponse } from "@/lib/services/payee-service";
import { SavedReportService } from "@/lib/services/saved-report-service";

const savedReports = new SavedReportService(db);

export const Route = createFileRoute(
	"/api/budgets/$budgetId/saved-reports/$reportId",
)({
	server: {
		handlers: {
			PATCH: async ({ request, params: { budgetId, reportId } }) => {
				const { budgetRole } = await requireBudgetAccess(request, budgetId);
				const input = updateSavedReportInput.safeParse(
					await request.json().catch(() => null),
				);
				if (!input.success)
					return Response.json(
						{ error: "Invalid Saved Report" },
						{ status: 400 },
					);
				return ledgerResponse(() =>
					savedReports.update(budgetId, reportId, input.data, budgetRole),
				);
			},
			DELETE: async ({ request, params: { budgetId, reportId } }) => {
				const { budgetRole } = await requireBudgetAccess(request, budgetId);
				return ledgerResponse(() => {
					savedReports.delete(budgetId, reportId, budgetRole);
					return { ok: true };
				});
			},
		},
	},
});

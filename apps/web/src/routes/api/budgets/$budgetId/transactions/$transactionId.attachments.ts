import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { readAttachmentUpload } from "@/lib/attachments/upload-request";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { createAttachmentService } from "@/lib/services/attachment-service";
import { ledgerResponse } from "@/lib/services/payee-service";
import { getConfig } from "@/server/config";

export const Route = createFileRoute(
	"/api/budgets/$budgetId/transactions/$transactionId/attachments",
)({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					return createAttachmentService(db, getConfig()).list(
						params.budgetId,
						params.transactionId,
					);
				}),
			POST: ({ request, params }) =>
				ledgerResponse(async () => {
					const access = await requireBudgetAccess(
						request,
						params.budgetId,
						"editor",
					);
					const config = getConfig();
					const upload = await readAttachmentUpload(
						request,
						config.attachments.maxBytes,
					);
					return createAttachmentService(db, config).upload(
						params.budgetId,
						params.transactionId,
						upload,
						{ userId: access.user.id, role: access.budgetRole },
					);
				}, 201),
		},
	},
});

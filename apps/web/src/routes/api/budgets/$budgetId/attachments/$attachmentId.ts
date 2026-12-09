import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { attachmentDownloadResponse } from "@/lib/attachments/download-response";
import { requireBudgetAccess } from "@/lib/auth-middleware";
import { createAttachmentService } from "@/lib/services/attachment-service";
import { ledgerResponse } from "@/lib/services/payee-service";
import { getConfig } from "@/server/config";

export const Route = createFileRoute(
	"/api/budgets/$budgetId/attachments/$attachmentId",
)({
	server: {
		handlers: {
			GET: ({ request, params }) =>
				ledgerResponse(async () => {
					await requireBudgetAccess(request, params.budgetId, "viewer");
					const { attachment, file } = await createAttachmentService(
						db,
						getConfig(),
					).open(params.budgetId, params.attachmentId);
					return attachmentDownloadResponse(attachment, file);
				}),
		},
	},
});

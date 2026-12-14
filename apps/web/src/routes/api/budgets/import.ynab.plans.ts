import { createFileRoute } from "@tanstack/react-router";
import { requireSession } from "@/lib/auth-middleware";
import {
	MAX_YNAB_PLANS_REQUEST_BYTES,
	ynabListPlansInput,
} from "@/lib/contracts/migration";
import { migrationImportResponse } from "@/lib/migration/migration-import-service";
import { listYnabPlans } from "@/lib/migration/ynab-api";

/**
 * Lists sanitized YNAB plans for a transient in-memory Personal Access Token
 * supplied in the JSON request body. Never persists or logs the token.
 */
export const Route = createFileRoute("/api/budgets/import/ynab/plans")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				await requireSession(request);
				return migrationImportResponse(
					request,
					ynabListPlansInput,
					async ({ accessToken }) => {
						const plans = await listYnabPlans(accessToken);
						return Response.json({ plans });
					},
					{
						maxBytes: MAX_YNAB_PLANS_REQUEST_BYTES,
						invalidMessage: "Provide a valid YNAB Personal Access Token.",
					},
				);
			},
		},
	},
});

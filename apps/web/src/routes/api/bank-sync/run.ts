import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { runCronSync } from "@/lib/bank-sync/cron-trigger";
import { ledgerResponse } from "@/lib/services/payee-service";
import { getConfig } from "@/server/config";

/**
 * External-cron trigger for every Budget's due Bank Connections. Requires
 * `Authorization: Bearer <secret>`, the secret being the contents of the file
 * that `OPENBUDGET_BANK_SYNC_CRON_SECRET_FILE` names.
 */
export const Route = createFileRoute("/api/bank-sync/run")({
	server: {
		handlers: {
			POST: ({ request }) =>
				ledgerResponse(() =>
					runCronSync(db, {
						authorization: request.headers.get("authorization"),
						cronSecret: getConfig().secrets.getBankSyncCronSecret(),
					}),
				),
		},
	},
});

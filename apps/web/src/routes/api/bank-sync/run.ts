import { createFileRoute } from "@tanstack/react-router";
import { db } from "@/db";
import { runCronSync } from "@/lib/bank-sync/cron-trigger";
import { ledgerResponse } from "@/lib/services/payee-service";

/**
 * External-cron trigger for every Budget's due Bank Connections. Requires
 * `Authorization: Bearer $BANK_SYNC_CRON_SECRET`.
 */
export const Route = createFileRoute("/api/bank-sync/run")({
	server: {
		handlers: {
			POST: ({ request }) =>
				ledgerResponse(() =>
					runCronSync(db, {
						authorization: request.headers.get("authorization"),
						env: process.env,
					}),
				),
		},
	},
});

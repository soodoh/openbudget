/**
 * The external-cron trigger: deployments that set
 * `SYNC_SCHEDULER_ENABLED=false` call it on their own schedule. It runs the
 * same leased runner as the in-process scheduler, so the two can overlap
 * safely. Callers authenticate with `Authorization: Bearer
 * $BANK_SYNC_CRON_SECRET`; without that variable the trigger rejects everyone.
 */
import { timingSafeEqual } from "node:crypto";
import { requireBankSyncEnabled } from "@/lib/bank-sync/availability";
import type { SyncRunnerDeps } from "@/lib/bank-sync/sync-runner";
import { syncDueConnections } from "@/lib/bank-sync/sync-scheduler";
import type { BankSyncRunDto } from "@/lib/contracts/bank-sync";
import { getVault } from "@/lib/crypto/vault";
import { type LedgerDb, ServiceError } from "@/lib/services/payee-service";

export const CRON_SECRET_ENV = "BANK_SYNC_CRON_SECRET";

export interface CronSyncRun extends Partial<BankSyncRunDto> {
	connectionId: string;
	status: "synced" | "failed" | "skipped_locked";
}

/** Throws 401 unless the header carries the configured secret. */
export function requireCronSecret(
	authorization: string | null,
	env: Record<string, string | undefined>,
): void {
	const secret = env[CRON_SECRET_ENV]?.trim();
	const presented = /^Bearer\s+(.+)$/i.exec(authorization ?? "")?.[1]?.trim();
	if (!secret) {
		throw new ServiceError(
			401,
			`Set ${CRON_SECRET_ENV} to enable the Bank Sync cron trigger`,
		);
	}
	const expected = Buffer.from(secret);
	const given = Buffer.from(presented ?? "");
	if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
		throw new ServiceError(401, "Unauthorized");
	}
}

/** Authenticates the caller, then syncs every due Bank Connection. */
export async function runCronSync(
	db: LedgerDb,
	{
		authorization,
		env,
		clock = () => new Date(),
		deps = { vault: getVault },
	}: {
		authorization: string | null;
		env: Record<string, string | undefined>;
		clock?: () => Date;
		deps?: SyncRunnerDeps;
	},
): Promise<{ runs: CronSyncRun[] }> {
	requireCronSecret(authorization, env);
	requireBankSyncEnabled(deps.vault());
	const outcomes = await syncDueConnections(db, { clock, deps });
	return {
		runs: outcomes.map((outcome): CronSyncRun => {
			if (outcome.status === "skipped_locked") return outcome;
			const { outcomes: _counts, ...summary } = outcome.result;
			return {
				connectionId: outcome.connectionId,
				status: outcome.status,
				...summary,
			};
		}),
	};
}

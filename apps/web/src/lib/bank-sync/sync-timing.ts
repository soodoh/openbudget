/** Bank Sync timing rules: schedule, retry backoff, lease and cooldown. */
import { SYNC_NOW_COOLDOWN_SECONDS } from "@/lib/contracts/bank-sync";

/** How long a run may hold a connection before another run may take over. */
export const SYNC_LEASE_MINUTES = 15;
/** First retry delay after a failed sync; it doubles per failure in a row. */
export const RETRY_BACKOFF_BASE_MINUTES = 15;
/** Longest delay between retries of a failing connection. */
export const RETRY_BACKOFF_CAP_MINUTES = 24 * 60;

const MINUTE_MS = 60_000;
export const addMinutes = (date: Date, minutes: number) =>
	new Date(date.getTime() + minutes * MINUTE_MS);

/** When a connection last synced at `from` syncs next: interval + jitter. */
export function nextScheduledSyncAt(
	from: Date,
	connection: { syncIntervalMinutes: number; jitterOffsetMinutes: number },
): Date {
	return addMinutes(
		from,
		connection.syncIntervalMinutes + connection.jitterOffsetMinutes,
	);
}

/** Minutes before retrying after the `failures`-th failed sync in a row. */
export function retryBackoffMinutes(failures: number): number {
	return Math.min(
		RETRY_BACKOFF_BASE_MINUTES * 2 ** Math.max(0, failures - 1),
		RETRY_BACKOFF_CAP_MINUTES,
	);
}

/** Seconds until Sync Now may run again; 0 when it may run now. */
export function syncNowRetryAfterSeconds(
	lastManualSyncAt: Date | null,
	now: Date,
): number {
	if (!lastManualSyncAt) return 0;
	const elapsedMs = now.getTime() - lastManualSyncAt.getTime();
	return Math.max(
		0,
		Math.ceil((SYNC_NOW_COOLDOWN_SECONDS * 1000 - elapsedMs) / 1000),
	);
}

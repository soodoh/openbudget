/** Cooldowns on actions a member starts by hand (Sync Now, Refresh Prices). */
import { ServiceError } from "@/lib/services/payee-service";

/** Seconds until the action may run again; 0 when it may run now. */
export function cooldownSecondsLeft(
	lastRunAt: Date | null | undefined,
	now: Date,
	cooldownSeconds: number,
): number {
	if (!lastRunAt) return 0;
	const elapsedMs = now.getTime() - lastRunAt.getTime();
	return Math.max(0, Math.ceil((cooldownSeconds * 1000 - elapsedMs) / 1000));
}

/** A `429` with `Retry-After`, also in the body as `retryAfterSeconds`. */
export function cooldownError(
	action: string,
	retryAfterSeconds: number,
): ServiceError {
	const minutesLeft = Math.ceil(retryAfterSeconds / 60);
	return new ServiceError(
		429,
		`${action} is available again in ${minutesLeft} ${minutesLeft === 1 ? "minute" : "minutes"}.`,
		{ retryAfterSeconds },
		{ "Retry-After": String(retryAfterSeconds) },
	);
}

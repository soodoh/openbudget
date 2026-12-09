/**
 * A sliding-window log rate limiter, in memory: OpenBudget is one process on
 * one SQLite file, so the window needs no shared store and a restart clears it.
 */

export const RATE_LIMIT_WINDOW_MS = 60_000;

export interface RateLimitResult {
	readonly allowed: boolean;
	readonly limit: number;
	/** Requests still allowed in the current window, after this one. */
	readonly remaining: number;
	/** Whole seconds until the oldest counted request leaves the window. */
	readonly resetSeconds: number;
}

export class SlidingWindowLimiter {
	private readonly hits = new Map<string, number[]>();
	private lastSweep = 0;

	/**
	 * Counts one request for `key` unless `limit` requests already fall in the
	 * last minute. Refused requests are not counted, so they never extend the wait.
	 */
	take(key: string, limit: number, now: number): RateLimitResult {
		this.sweep(now);
		const windowStart = now - RATE_LIMIT_WINDOW_MS;
		const recent = (this.hits.get(key) ?? []).filter(
			(hitAt) => hitAt > windowStart,
		);
		const allowed = recent.length < limit;
		if (allowed) recent.push(now);
		this.hits.set(key, recent);
		return {
			allowed,
			limit,
			remaining: Math.max(0, limit - recent.length),
			resetSeconds: Math.ceil((recent[0] + RATE_LIMIT_WINDOW_MS - now) / 1000),
		};
	}

	/** Forgets keys with no request in the window, so idle tokens cost nothing. */
	private sweep(now: number): void {
		if (now - this.lastSweep < RATE_LIMIT_WINDOW_MS) return;
		this.lastSweep = now;
		const windowStart = now - RATE_LIMIT_WINDOW_MS;
		for (const [key, hits] of this.hits) {
			if (hits.every((hitAt) => hitAt <= windowStart)) this.hits.delete(key);
		}
	}
}

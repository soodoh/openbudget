/** How often the in-process schedulers look for due work. */
export const SCHEDULER_TICK_MS = 60_000;

/** A log line that never carries credentials embedded in URLs. */
export function describeError(error: unknown): string {
	if (!(error instanceof Error)) return "Unknown error";
	return `${error.name}: ${error.message.replace(/\/\/[^/\s@]+@/g, "//[redacted]@")}`;
}

/**
 * Runs `task` every `intervalMs`, skipping a tick that finds the previous one
 * still running. Failures are logged under `name`. Returns a stop function.
 */
export function startInProcessScheduler(
	name: string,
	task: () => Promise<unknown>,
	intervalMs = SCHEDULER_TICK_MS,
): () => void {
	let running = false;
	const timer = setInterval(() => {
		if (running) return;
		running = true;
		task()
			.catch((error: unknown) => {
				console.error(`${name} scheduler tick failed`, describeError(error));
			})
			.finally(() => {
				running = false;
			});
	}, intervalMs);
	timer.unref();
	return () => clearInterval(timer);
}

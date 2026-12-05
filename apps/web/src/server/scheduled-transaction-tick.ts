import type { NitroAppPlugin } from "nitro/types";
import { db } from "../db";
import { startScheduledTransactionTick } from "../lib/services/scheduled-transaction-tick";

const scheduledTransactionTick: NitroAppPlugin = ({ hooks }) => {
	const intervalMs = Number(
		process.env.SCHEDULED_TRANSACTION_TICK_INTERVAL_MS ?? 0,
	);
	if (intervalMs === 0) return;
	if (
		!Number.isInteger(intervalMs) ||
		intervalMs < 0 ||
		intervalMs > 2_147_483_647
	) {
		console.error(
			"SCHEDULED_TRANSACTION_TICK_INTERVAL_MS must be 0 or a positive integer in milliseconds (at most 2147483647)",
		);
		return;
	}
	const stop = startScheduledTransactionTick(db, intervalMs);
	process.once("exit", stop);
	hooks.hook("close", () => {
		process.off("exit", stop);
		stop();
	});
};

export default scheduledTransactionTick;

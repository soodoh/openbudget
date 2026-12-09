import type { NitroAppPlugin } from "nitro/types";
import { db } from "../db";
import { startScheduledTransactionTick } from "../lib/services/scheduled-transaction-tick";
import { getConfig } from "./config";

const scheduledTransactionTick: NitroAppPlugin = ({ hooks }) => {
	const intervalMs = getConfig().scheduledTransactionTickIntervalMs;
	if (intervalMs === 0) return;
	const stop = startScheduledTransactionTick(db, intervalMs);
	process.once("exit", stop);
	hooks.hook("close", () => {
		process.off("exit", stop);
		stop();
	});
};

export default scheduledTransactionTick;

import type { NitroAppPlugin } from "nitro/types";
import { db } from "../db";
import { startPriceRefreshSchedulerIfEnabled } from "../lib/market-data/price-refresh";
import { createPriceRefreshService } from "../lib/market-data/price-refresh-runtime";
import { getConfig } from "./config";

/** Runs the daily market price refresh unless OPENBUDGET_SYNC_SCHEDULER_ENABLED=false. */
const marketPriceScheduler: NitroAppPlugin = ({ hooks }) => {
	const stop = startPriceRefreshSchedulerIfEnabled(
		createPriceRefreshService(db),
		getConfig().syncSchedulerEnabled,
	);
	if (!stop) return;
	process.once("exit", stop);
	hooks.hook("close", () => {
		process.off("exit", stop);
		stop();
	});
};

export default marketPriceScheduler;

import type { NitroAppPlugin } from "nitro/types";
import { db } from "../db";
import { startBankSyncSchedulerIfEnabled } from "../lib/bank-sync/sync-scheduler";
import { getVault } from "../lib/crypto/vault";
import { getConfig } from "./config";

/** Runs the in-process Bank Sync scheduler unless OPENBUDGET_SYNC_SCHEDULER_ENABLED=false. */
const bankSyncScheduler: NitroAppPlugin = ({ hooks }) => {
	const stop = startBankSyncSchedulerIfEnabled(
		db,
		getConfig().syncSchedulerEnabled,
		{ vault: getVault },
	);
	if (!stop) return;
	process.once("exit", stop);
	hooks.hook("close", () => {
		process.off("exit", stop);
		stop();
	});
};

export default bankSyncScheduler;

import type { NitroAppPlugin } from "nitro/types";
import { db } from "../db";
import { startBankSyncSchedulerFromEnv } from "../lib/bank-sync/sync-scheduler";
import { getVault } from "../lib/crypto/vault";

/** Runs the in-process Bank Sync scheduler unless SYNC_SCHEDULER_ENABLED=false. */
const bankSyncScheduler: NitroAppPlugin = ({ hooks }) => {
	const stop = startBankSyncSchedulerFromEnv(db, process.env, {
		vault: getVault,
	});
	if (!stop) return;
	process.once("exit", stop);
	hooks.hook("close", () => {
		process.off("exit", stop);
		stop();
	});
};

export default bankSyncScheduler;

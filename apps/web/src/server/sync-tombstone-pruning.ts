import type { NitroAppPlugin } from "nitro/types";
import { db } from "../db";
import { startSyncTombstonePruning } from "../lib/services/sync-tombstone-pruning";

/** Prunes Delta Sync tombstones older than 90 days at startup and then daily. */
const syncTombstonePruning: NitroAppPlugin = ({ hooks }) => {
	const stop = startSyncTombstonePruning(db);
	process.once("exit", stop);
	hooks.hook("close", () => {
		process.off("exit", stop);
		stop();
	});
};

export default syncTombstonePruning;

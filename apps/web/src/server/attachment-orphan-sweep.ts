import type { NitroAppPlugin } from "nitro/types";
import { db } from "../db";
import { startAttachmentOrphanSweep } from "../lib/attachments/orphan-sweep";

/**
 * Deletes Attachment files with no row and drains the deletion queue every
 * `OPENBUDGET_ATTACHMENT_ORPHAN_SWEEP_INTERVAL_MS`, waiting one interval after
 * startup before the first run.
 */
const attachmentOrphanSweep: NitroAppPlugin = ({ hooks }) => {
	const stop = startAttachmentOrphanSweep(db);
	process.once("exit", stop);
	hooks.hook("close", () => {
		process.off("exit", stop);
		stop();
	});
};

export default attachmentOrphanSweep;

import { CONTINUE, type PostedRowStage } from "./types";

/** Rows dated before the link's Sync Start Date are never imported. */
export const skipBeforeSyncStartDate: PostedRowStage = (ctx, row) =>
	row.date < ctx.link.syncStartDate
		? { done: true, outcome: "before_sync_start_date" }
		: CONTINUE;

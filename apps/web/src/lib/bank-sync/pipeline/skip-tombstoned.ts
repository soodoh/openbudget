import { isTombstoned } from "@/lib/bank-sync/tombstones";
import { CONTINUE, type PostedRowStage } from "./types";

/** A row the user deleted from this account is never imported again. */
export const skipTombstoned: PostedRowStage = (ctx, row) =>
	isTombstoned(ctx.tx, {
		accountId: ctx.account.id,
		provider: ctx.connection.provider,
		externalTransactionId: row.externalTransactionId,
	})
		? { done: true, outcome: "deleted_by_user" }
		: CONTINUE;

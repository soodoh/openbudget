import {
	applyMatch,
	findMatchCandidate,
	TRANSACTION_MATCH_WINDOW_DAYS,
} from "@/lib/bank-sync/transaction-match";
import { CONTINUE, type PostedRowStage } from "./types";

/**
 * Transaction Match (±10 days): a posted row the user already entered pairs
 * with that entry instead of becoming a new row. Runs before Transaction
 * Rules, which therefore never touch a matched row.
 */
export const matchExistingTransaction: PostedRowStage = (ctx, row) => {
	const candidate = findMatchCandidate(ctx.tx, {
		accountId: ctx.account.id,
		amount: row.amount,
		date: row.date,
		windowDays: TRANSACTION_MATCH_WINDOW_DAYS,
	});
	if (!candidate) return CONTINUE;
	applyMatch(ctx.tx, candidate.id, row, ctx.connection.id);
	return { done: true, outcome: "matched", transactionId: candidate.id };
};

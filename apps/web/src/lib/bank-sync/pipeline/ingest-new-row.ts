import { ingestPostedRow } from "@/lib/services/posted-row-ingestion";
import type { PostedRowStage } from "./types";

/**
 * The last stage: a row no earlier stage settled becomes a new transaction
 * through the shared ingestion step (Transaction Rules, Payee fallback),
 * cleared and in the Review Queue with its Original Statement.
 */
export const ingestNewRow: PostedRowStage = (ctx, row) => {
	const transactionId = ingestPostedRow(
		ctx.tx,
		ctx.ruleSet,
		{ id: ctx.account.id, budgetId: ctx.budgetId },
		{
			date: row.date,
			amount: row.amount,
			originalStatement: row.originalStatement,
			payeeName: row.payeeName,
			memo: row.memo,
			externalId: row.externalTransactionId,
		},
		{ cleared: true, bankConnectionId: ctx.connection.id },
	);
	return { done: true, outcome: "ingested", transactionId };
};

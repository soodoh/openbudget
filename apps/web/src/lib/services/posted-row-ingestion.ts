import { eq } from "drizzle-orm";
import { financialAccount, transaction } from "@/db/schema";
import type { Day, Minor } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import type { DbExecutor } from "@/lib/services/payee-service";
import {
	attributedReviewerId,
	decideNewRowReview,
	loadReviewPolicy,
} from "@/lib/services/review-policy";
import {
	type BudgetRuleSet,
	loadBudgetRuleSet,
} from "@/lib/services/rule-engine-service";
import {
	newRowRuleSubject,
	writeRuleOutcome,
} from "@/lib/services/rule-outcome";

/**
 * A posted row from a statement or a bank feed, already parsed. The caller
 * decides which rows are new: this step never checks for duplicates.
 */
export interface PostedRow {
	date: Day;
	amount: Minor;
	originalStatement: string | null;
	payeeName: string | null;
	memo: string | null;
	/** The source's stable id for the row, stored so re-ingests can skip it. */
	externalId: string;
}

export interface IngestionAccount {
	id: string;
	budgetId: string;
}

export interface IngestionOptions {
	/** File import lands rows uncleared; Bank Sync lands them cleared. */
	cleared: boolean;
	/**
	 * Set for Bank Sync: the row's `externalId` is stored as its
	 * `externalTransactionId` with this Bank Connection. Without it the
	 * `externalId` is a file import's `importId`. Null keeps a synced row
	 * whose Bank Connection was removed (Unmatch after Disconnect).
	 */
	bankConnectionId?: string | null;
}

/**
 * Turns newly ingested posted rows into ledger transactions inside the
 * caller's open DB transaction. Each row runs the Transaction Rules cascade
 * then the Payee fallback; a Payee a rule named is created once the cascade
 * settles, rule split lines are written, and a Convert to Transfer links or
 * creates its counterpart. Returns the created transaction ids in row order.
 */
export function ingestPostedRows(
	tx: DbExecutor,
	account: IngestionAccount,
	rows: readonly PostedRow[],
	options: IngestionOptions,
): string[] {
	const ruleSet = loadBudgetRuleSet(tx, account.budgetId);
	return rows.map((row) => ingestPostedRow(tx, ruleSet, account, row, options));
}

/**
 * Ingests one posted row with an already loaded rule set, for pipelines that
 * decide row by row (Bank Sync). Payees a rule creates are added to
 * `ruleSet.catalog`, so later rows in the same run reuse them.
 */
export function ingestPostedRow(
	tx: DbExecutor,
	ruleSet: BudgetRuleSet,
	account: IngestionAccount,
	row: PostedRow,
	options: IngestionOptions,
): string {
	const policy = loadReviewPolicy(tx, account.budgetId);
	// The Budget's auto-flag preferences decide whether an imported row lands as
	// Needs Review, with its Member Attribution as the suggested Reviewer.
	const decideReview = (
		attributedUserId: string | null,
		uncategorized: boolean,
	) =>
		decideNewRowReview(policy, {
			origin: "imported",
			uncategorized,
			attributedReviewerId: attributedReviewerId(
				tx,
				account.budgetId,
				attributedUserId,
			),
		});
	const subject = newRowRuleSubject(tx, ruleSet.catalog, {
		accountId: account.id,
		amount: row.amount,
		originalStatement: row.originalStatement,
		payeeName: row.payeeName,
		memo: row.memo,
	});
	const evaluation = ruleSet.evaluate({
		...subject,
		...decideReview(subject.attributedUserId, false),
	});
	let { after } = evaluation;
	const ruleSetReview = ruleSet.rules.some(
		(rule) =>
			evaluation.matchedRuleIds.includes(rule.id) &&
			rule.actions.setReviewStatus !== undefined,
	);
	// Unless a matched rule explicitly set reviewStatus, re-decide from the
	// post-rule classification and final Member Attribution.
	if (!ruleSetReview) {
		const onBudget = tx
			.select({ onBudget: financialAccount.onBudget })
			.from(financialAccount)
			.where(eq(financialAccount.id, account.id))
			.get()?.onBudget;
		const uncategorized =
			onBudget !== false &&
			after.categoryId === null &&
			after.transferAccountId === null &&
			!after.splitLines;
		after = {
			...after,
			...decideReview(after.attributedUserId, uncategorized),
		};
	}

	const synced = options.bankConnectionId !== undefined;
	return writeRuleOutcome(
		tx,
		{ budgetId: account.budgetId, catalog: ruleSet.catalog },
		{ before: evaluation.before, after, date: row.date },
		(columns) => {
			const id = generateId();
			const now = new Date();
			tx.insert(transaction)
				.values({
					...columns,
					id,
					accountId: account.id,
					date: row.date,
					amount: row.amount,
					originalStatement: row.originalStatement,
					cleared: options.cleared,
					reconciled: false,
					entryKind: "normal",
					importId: synced ? null : row.externalId,
					bankConnectionId: options.bankConnectionId ?? null,
					externalTransactionId: synced ? row.externalId : null,
					createdAt: now,
					updatedAt: now,
				})
				.run();
			return id;
		},
	);
}

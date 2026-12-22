import { eq } from "drizzle-orm";
import {
	financialAccount,
	payee,
	transaction,
	transactionTag,
} from "@/db/schema";
import type { Day, Minor } from "@/lib/contracts/common";
import { goalLinkOf } from "@/lib/contracts/goals";
import { generateId } from "@/lib/id";
import { goalLinkColumns } from "@/lib/services/goal-links";
import type { DbExecutor } from "@/lib/services/payee-service";
import {
	attributedReviewerId,
	decideNewRowReview,
	loadReviewPolicy,
} from "@/lib/services/review-policy";
import {
	addCatalogPayee,
	type BudgetRuleSet,
	loadBudgetRuleSet,
	resolveRulePayeeName,
	ruleSplitLineToWrite,
} from "@/lib/services/rule-engine-service";
import { linkTransferCounterpart } from "@/lib/services/rule-transfer-counterpart";
import { replaceSplitLines } from "@/lib/services/split-lines";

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
	const now = new Date();
	const trimmedName = row.payeeName?.trim();
	// The row inherits its account's Member Attribution and the Budget's
	// auto-flag preferences decide whether it starts as Needs Review.
	const policy = loadReviewPolicy(tx, account.budgetId);
	const accountRow = tx
		.select({
			attributedUserId: financialAccount.attributedUserId,
			onBudget: financialAccount.onBudget,
		})
		.from(financialAccount)
		.where(eq(financialAccount.id, account.id))
		.get();
	const attributedUserId = accountRow?.attributedUserId ?? null;
	const attributedReviewer = attributedReviewerId(
		tx,
		account.budgetId,
		attributedUserId,
	);
	const initial = decideNewRowReview(policy, {
		origin: "imported",
		uncategorized: false,
		attributedReviewerId: attributedReviewer,
	});
	const evaluation = ruleSet.evaluate({
		accountId: account.id,
		amount: row.amount,
		originalStatement: row.originalStatement,
		payee: trimmedName
			? resolveRulePayeeName(ruleSet.catalog, trimmedName)
			: null,
		categoryId: null,
		isSplit: false,
		transferAccountId: null,
		memo: row.memo,
		tagIds: [],
		isHidden: false,
		reviewStatus: initial.reviewStatus,
		reviewerId: initial.reviewerId,
		attributedUserId,
		entryKind: "normal",
	});
	const result = { ...evaluation.after };
	const ruleSetReview = ruleSet.rules.some(
		(rule) =>
			evaluation.matchedRuleIds.includes(rule.id) &&
			rule.actions.setReviewStatus !== undefined,
	);
	// Unless a matched rule explicitly set reviewStatus, re-decide from the
	// post-rule classification and final Member Attribution.
	if (!ruleSetReview) {
		const uncategorized =
			accountRow?.onBudget !== false &&
			result.categoryId === null &&
			result.transferAccountId === null &&
			!result.splitLines;
		Object.assign(
			result,
			decideNewRowReview(policy, {
				origin: "imported",
				uncategorized,
				attributedReviewerId: attributedReviewerId(
					tx,
					account.budgetId,
					result.attributedUserId,
				),
			}),
		);
	}

	// The Payee is created only once the cascade settles, so a raw
	// statement a rule renamed never becomes a Payee.
	let payeeId = result.payee?.id ?? null;
	if (result.payee && payeeId === null) {
		payeeId = generateId();
		tx.insert(payee)
			.values({
				id: payeeId,
				budgetId: account.budgetId,
				name: result.payee.name,
				autoCategoryId: null,
				createdAt: now,
				updatedAt: now,
			})
			.run();
		addCatalogPayee(ruleSet.catalog, {
			id: payeeId,
			name: result.payee.name,
			autoCategoryId: null,
		});
	}

	const synced = options.bankConnectionId !== undefined;
	const transactionId = generateId();
	tx.insert(transaction)
		.values({
			id: transactionId,
			accountId: account.id,
			date: row.date,
			amount: row.amount,
			payeeId,
			categoryId: result.categoryId,
			memo: result.memo,
			originalStatement: row.originalStatement,
			cleared: options.cleared,
			reconciled: false,
			reviewStatus: result.reviewStatus,
			reviewerId: result.reviewerId,
			attributedUserId: result.attributedUserId ?? null,
			...goalLinkColumns(goalLinkOf(result)),
			isHidden: result.isHidden,
			entryKind: "normal",
			importId: synced ? null : row.externalId,
			bankConnectionId: options.bankConnectionId ?? null,
			externalTransactionId: synced ? row.externalId : null,
			createdAt: now,
			updatedAt: now,
		})
		.run();
	if (result.tagIds.length > 0) {
		tx.insert(transactionTag)
			.values(result.tagIds.map((tagId) => ({ transactionId, tagId })))
			.run();
	}
	if (result.splitLines) {
		replaceSplitLines(
			tx,
			transactionId,
			result.splitLines.map(ruleSplitLineToWrite),
		);
	}
	if (result.transferAccountId !== null) {
		linkTransferCounterpart(
			tx,
			{
				id: transactionId,
				accountId: account.id,
				date: row.date,
				amount: row.amount,
				memo: result.memo,
				reviewStatus: result.reviewStatus,
				reviewerId: result.reviewerId,
				isHidden: result.isHidden,
			},
			result.transferAccountId,
		);
	}
	return transactionId;
}

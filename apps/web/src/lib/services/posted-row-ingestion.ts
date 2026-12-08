import { payee, transaction, transactionTag } from "@/db/schema";
import type { Day, Minor } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import type { DbExecutor } from "@/lib/services/payee-service";
import {
	addCatalogPayee,
	loadBudgetRuleSet,
	resolveRulePayeeName,
} from "@/lib/services/rule-engine-service";
import { writeRuleSplitLines } from "@/lib/services/rule-split-writer";
import { linkTransferCounterpart } from "@/lib/services/rule-transfer-counterpart";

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
): string[] {
	const ruleSet = loadBudgetRuleSet(tx, account.budgetId);
	const now = new Date();
	const createdIds: string[] = [];

	for (const row of rows) {
		const trimmedName = row.payeeName?.trim();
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
			reviewStatus: "needs_review",
			reviewerId: null,
			entryKind: "normal",
		});
		const result = evaluation.after;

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
				cleared: false,
				reconciled: false,
				reviewStatus: result.reviewStatus,
				reviewerId: result.reviewerId,
				isHidden: result.isHidden,
				entryKind: "normal",
				importId: row.externalId,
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
			writeRuleSplitLines(tx, transactionId, result.splitLines);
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

		createdIds.push(transactionId);
	}

	return createdIds;
}

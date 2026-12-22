import { createHash } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import {
	goal,
	transaction,
	transactionSplit,
	transactionSplitTag,
	transactionTag,
} from "@/db/schema";
import { type GoalLinkFields, goalLinkOf } from "@/lib/contracts/goals";
import type {
	RuleApplyBatchSnapshot,
	RuleApplyRowState,
	RuleApplySplitState,
} from "@/lib/contracts/transaction-rules";
import { goalLinkColumns } from "@/lib/services/goal-links";
import { clearNonMemberAttribution } from "@/lib/services/member-attribution";
import type { DbExecutor } from "@/lib/services/payee-service";
import { clearIneligibleReviewers } from "@/lib/services/review-policy";
import { loadBudgetRuleSet } from "@/lib/services/rule-engine-service";
import { replaceSplitLines, splitLineOrder } from "@/lib/services/split-lines";

/** Keeps `inArray` lists well under SQLite's bound-parameter limit. */
const ID_CHUNK = 500;

function chunks<T>(values: readonly T[]): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < values.length; i += ID_CHUNK) {
		out.push(values.slice(i, i + ID_CHUNK));
	}
	return out;
}

function groupTags(pairs: { ownerId: string; tagId: string }[]) {
	const byOwner = new Map<string, string[]>();
	for (const { ownerId, tagId } of pairs) {
		const list = byOwner.get(ownerId) ?? [];
		list.push(tagId);
		byOwner.set(ownerId, list);
	}
	for (const list of byOwner.values()) list.sort();
	return byOwner;
}

/**
 * Reads what Undo restores about each row: the row's own fields, its Tags,
 * and its split lines with their Tags. Missing ids are left out.
 */
export function captureRuleApplyRows(
	db: DbExecutor,
	transactionIds: readonly string[],
): Map<string, RuleApplyRowState> {
	const states = new Map<string, RuleApplyRowState>();
	for (const ids of chunks([...new Set(transactionIds)])) {
		const tagsByRow = groupTags(
			db
				.select({
					ownerId: transactionTag.transactionId,
					tagId: transactionTag.tagId,
				})
				.from(transactionTag)
				.where(inArray(transactionTag.transactionId, ids))
				.all(),
		);
		const splitRows = db
			.select()
			.from(transactionSplit)
			.where(inArray(transactionSplit.transactionId, ids))
			.orderBy(splitLineOrder())
			.all();
		const tagsBySplit = groupTags(
			chunks(splitRows.map((line) => line.id)).flatMap((splitIds) =>
				db
					.select({
						ownerId: transactionSplitTag.splitId,
						tagId: transactionSplitTag.tagId,
					})
					.from(transactionSplitTag)
					.where(inArray(transactionSplitTag.splitId, splitIds))
					.all(),
			),
		);
		const splitsByRow = new Map<string, RuleApplySplitState[]>();
		for (const line of splitRows) {
			const list = splitsByRow.get(line.transactionId) ?? [];
			list.push({
				id: line.id,
				categoryId: line.categoryId,
				payeeId: line.payeeId,
				transferTransactionId: line.transferTransactionId,
				amount: line.amount,
				memo: line.memo,
				attributedUserId: line.attributedUserId,
				...goalLinkOf(line),
				tagIds: tagsBySplit.get(line.id) ?? [],
			});
			splitsByRow.set(line.transactionId, list);
		}
		for (const row of db
			.select()
			.from(transaction)
			.where(inArray(transaction.id, ids))
			.all()) {
			states.set(row.id, {
				id: row.id,
				accountId: row.accountId,
				date: row.date,
				amount: row.amount,
				payeeId: row.payeeId,
				categoryId: row.categoryId,
				memo: row.memo,
				cleared: row.cleared,
				reconciled: row.reconciled,
				transferTransactionId: row.transferTransactionId,
				reviewStatus: row.reviewStatus,
				reviewerId: row.reviewerId,
				reviewNote: row.reviewNote,
				attributedUserId: row.attributedUserId,
				...goalLinkOf(row),
				isHidden: row.isHidden,
				tagIds: tagsByRow.get(row.id) ?? [],
				splits: splitsByRow.get(row.id) ?? [],
			});
		}
	}
	return states;
}

/** A short fingerprint of `value`'s JSON, for detecting changed rows. */
export function fingerprint(value: unknown): string {
	return createHash("sha256").update(JSON.stringify(value)).digest("base64url");
}

/**
 * The fingerprint a batch stores for a row's post-apply state (null when the
 * row is gone). It covers split lines in ID order, whatever order they display
 * in, because batches saved before lines were read in display order used that.
 */
function rowVersion(state: RuleApplyRowState | undefined): string {
	return fingerprint(
		state
			? {
					...state,
					splits: [...state.splits].sort((a, b) =>
						a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
					),
				}
			: null,
	);
}

/**
 * Records a retroactive apply as it writes, for Undo. Call `touch` before the
 * batch first changes a row (including a linked transfer counterpart) and
 * `created` after it inserts one; `finish` fingerprints the post-apply state.
 */
export class RuleApplyRecorder {
	private readonly before = new Map<string, RuleApplyRowState>();
	private readonly created = new Set<string>();

	constructor(private readonly db: DbExecutor) {}

	touch(transactionId: string): void {
		if (this.before.has(transactionId) || this.created.has(transactionId)) {
			return;
		}
		const state = captureRuleApplyRows(this.db, [transactionId]).get(
			transactionId,
		);
		if (state) this.before.set(transactionId, state);
	}

	recordCreated(transactionId: string): void {
		this.created.add(transactionId);
	}

	get touchedCount(): number {
		return this.before.size;
	}

	finish(): RuleApplyBatchSnapshot {
		const after = captureRuleApplyRows(this.db, [
			...this.before.keys(),
			...this.created,
		]);
		const versionOf = (id: string) => rowVersion(after.get(id));
		return {
			rows: [...this.before.values()].map((before) => ({
				before,
				afterVersion: versionOf(before.id),
			})),
			createdTransactions: [...this.created].map((id) => ({
				id,
				afterVersion: versionOf(id),
			})),
		};
	}
}

/** Ids whose current state no longer matches the batch's post-apply state. */
export function changedSinceApply(
	db: DbExecutor,
	snapshot: RuleApplyBatchSnapshot,
): string[] {
	const entries = [
		...snapshot.rows.map(({ before, afterVersion }) => ({
			id: before.id,
			afterVersion,
		})),
		...snapshot.createdTransactions,
	];
	const current = captureRuleApplyRows(
		db,
		entries.map(({ id }) => id),
	);
	return entries
		.filter(
			({ id, afterVersion }) => rowVersion(current.get(id)) !== afterVersion,
		)
		.map(({ id }) => id);
}

/**
 * Puts every row back as the batch found it and deletes rows it inserted.
 * Members demoted or removed since the apply are not brought back: an open
 * Reviewer assignment falls back to Anyone and Member Attribution to Shared.
 * Nor is anything deleted or merged away since: a Category or Payee comes back
 * empty, and a Tag or a link to a Goal is left off.
 */
export function restoreRuleApplyBatch(
	db: DbExecutor,
	budgetId: string,
	snapshot: RuleApplyBatchSnapshot,
): void {
	const now = new Date();
	const goalIds = new Set(
		db
			.select({ id: goal.id })
			.from(goal)
			.where(eq(goal.budgetId, budgetId))
			.all()
			.map(({ id }) => id),
	);
	const restoredLink = (fields: GoalLinkFields) => {
		const link = goalLinkOf(fields);
		return link && goalIds.has(link.goalId) ? link : null;
	};
	const { catalog } = loadBudgetRuleSet(db, budgetId);
	const restoredRefs = ({
		categoryId,
		payeeId,
	}: Pick<RuleApplySplitState, "categoryId" | "payeeId">) => ({
		categoryId:
			categoryId && catalog.categoryIds.has(categoryId) ? categoryId : null,
		payeeId: payeeId && catalog.payeesById.has(payeeId) ? payeeId : null,
	});
	const restoredTags = (tagIds: readonly string[]) =>
		tagIds.filter((tagId) => catalog.tagIds.has(tagId));
	for (const { before } of snapshot.rows) {
		const { id, tagIds, splits, ...fields } = before;
		db.update(transaction)
			.set({
				...fields,
				...restoredRefs(fields),
				// Unlinked states have no link fields, so name both columns to clear them.
				...goalLinkColumns(restoredLink(fields)),
				updatedAt: now,
			})
			.where(eq(transaction.id, id))
			.run();
		db.delete(transactionTag).where(eq(transactionTag.transactionId, id)).run();
		const tags = restoredTags(tagIds);
		if (tags.length > 0) {
			db.insert(transactionTag)
				.values(tags.map((tagId) => ({ transactionId: id, tagId })))
				.run();
		}
		replaceSplitLines(
			db,
			id,
			splits.map((line) => ({
				id: line.id,
				...restoredRefs(line),
				transferTransactionId: line.transferTransactionId,
				amount: line.amount,
				memo: line.memo,
				// Older snapshots omit it; nothing is inherited on a restore.
				attributedUserId: line.attributedUserId ?? null,
				goalLink: restoredLink(line),
				tagIds: restoredTags(line.tagIds),
			})),
		);
	}
	for (const ids of chunks(snapshot.rows.map(({ before }) => before.id))) {
		clearIneligibleReviewers(db, budgetId, ids);
		clearNonMemberAttribution(db, budgetId, ids);
	}
	const createdIds = snapshot.createdTransactions.map(({ id }) => id);
	for (const ids of chunks(createdIds)) {
		db.delete(transaction).where(inArray(transaction.id, ids)).run();
	}
}

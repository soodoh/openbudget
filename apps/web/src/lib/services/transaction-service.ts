import {
	and,
	desc,
	eq,
	getTableColumns,
	gt,
	gte,
	inArray,
	isNotNull,
	isNull,
	lte,
	or,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { z } from "zod";
import {
	budgetMember,
	category,
	financialAccount,
	payee,
	transaction,
	transactionAttachment,
	transactionSplit,
	transactionSplitTag,
	transactionTag,
} from "@/db/schema";
import { writeSyncTombstones } from "@/lib/bank-sync/tombstones";
import {
	type BudgetRole,
	canDuplicateEntryKind,
	canMoveEntryKind,
	DUPLICATE_ENTRY_KIND_FORBIDDEN,
	ENTRY_KINDS,
	GOAL_LINK_KINDS,
	isMoveDestination,
	isValidDay,
	isValidMinor,
	MAX_BULK_TRANSACTION_IDS,
	type Minor,
	MOVE_ENTRY_KIND_FORBIDDEN,
	REVIEW_STATUSES,
	SHARED_ATTRIBUTION_FILTER,
	TAG_FILTER_MODES,
	UNASSIGNED_REVIEWER_FILTER,
} from "@/lib/contracts/common";
import {
	type GoalLink,
	type GoalLinkFields,
	goalLinkOf,
} from "@/lib/contracts/goals";
import type * as Ledger from "@/lib/contracts/ledger";
import { generateId } from "@/lib/id";
import { getTodayInTimezone } from "@/lib/planning/occurrences";
import { AccountService, requireOpenAccounts } from "./account-service";
import {
	carriedGoalLink,
	goalLinkColumns,
	linkUnlessArchived,
	requireGoalLinkMode,
	requireGoalLinks,
	resolveGoalLink,
} from "./goal-links";
import {
	propagateAttributionToInheritedSplits,
	requireAttributionMember,
} from "./member-attribution";
import {
	removeCounterparts,
	requireCounterpartUnlocked,
	saveCounterpart,
} from "./paired-transfer";
import {
	type DbExecutor,
	type LedgerDb,
	ledgerInput,
	normalizeOptionalText,
	PayeeService,
	ReconciledTransactionError,
	requireBudget,
	requireCategories,
	requireWriteRole,
	ServiceError,
} from "./payee-service";
import {
	attributedReviewerId,
	clearIneligibleReviewers,
	decideNewRowReview,
	eligibleReviewerId,
	loadReviewPolicy,
} from "./review-policy";
import { loadTagsByOwnerId, requireTags } from "./tag-service";
import { insertSplitTags } from "./transaction-split-persistence";
import {
	requireCrossBoundaryCategory,
	transferCategoryAccountId,
} from "./transfer-validation";

const id = z.string().min(1);
const day = z.string().refine(isValidDay, "Expected a valid YYYY-MM-DD date");
const minor = z.number().refine(isValidMinor, "Expected integer minor units");
const reviewStatus = z.enum(REVIEW_STATUSES);
const nullableId = id.nullable();
const memo = z.string().nullable();
const reviewNote = z.string().nullable().optional();
const tagIdList = z.array(id);
/** Whether the two go together is `resolveGoalLink`'s rule (422). */
const goalLinkFields = {
	goalId: nullableId.optional(),
	goalLinkKind: z.enum(GOAL_LINK_KINDS).nullable().optional(),
};
const split = z.object({
	id: id.optional(),
	categoryId: nullableId.default(null),
	payeeId: nullableId.optional(),
	transferAccountId: nullableId.optional(),
	amount: minor,
	memo: memo.optional(),
	tagIds: tagIdList.optional(),
	attributedUserId: nullableId.optional(),
	...goalLinkFields,
});
const createInput = z.object({
	accountId: id,
	date: day,
	amount: minor,
	payeeId: nullableId.optional(),
	payeeName: z.string().optional(),
	categoryId: nullableId.optional(),
	memo: memo.optional(),
	originalStatement: z.string().nullable().optional(),
	cleared: z.boolean().optional(),
	reviewStatus: reviewStatus.optional(),
	reviewerId: nullableId.optional(),
	reviewNote,
	attributedUserId: nullableId.optional(),
	...goalLinkFields,
	isHidden: z.boolean().optional(),
	transferAccountId: nullableId.optional(),
	tagIds: tagIdList.optional(),
	splits: z.array(split).optional(),
});
const updateInput = createInput.omit({ originalStatement: true }).partial();
const filterInput = z
	.object({
		accountId: id,
		onBudget: z.boolean(),
		entryKind: z.enum(ENTRY_KINDS),
		transactionId: id,
		categoryId: id,
		categoryIds: z.array(id),
		uncategorized: z.boolean(),
		payeeId: id,
		startDate: day,
		endDate: day,
		cleared: z.boolean(),
		reconciled: z.boolean(),
		reviewStatus,
		reviewerId: id,
		attributedUserId: id,
		goalId: id,
		isHidden: z.boolean(),
		tagIds: tagIdList,
		tagFilterMode: z.enum(TAG_FILTER_MODES),
		hasAttachments: z.boolean(),
		search: z.string(),
		cursor: id,
		limit: z.number().int().positive(),
	})
	.partial();
const selection = z.object({
	transactionIds: z.array(id).min(1).max(MAX_BULK_TRANSACTION_IDS),
});
const deleteInput = z.object({
	confirmedSplitRemovals: z
		.array(
			z.object({
				splitId: id,
				amount: minor,
				deletesParent: z.boolean(),
				parentAccountId: id,
				parentDate: day,
			}),
		)
		.max(MAX_BULK_TRANSACTION_IDS)
		.optional(),
});
const bulkInput = z.discriminatedUnion("action", [
	selection.extend({ action: z.literal("delete"), ...deleteInput.shape }),
	selection.extend({ action: z.literal("duplicate") }),
	selection.extend({
		action: z.literal("move_to_account"),
		destinationAccountId: id,
		confirmedReconciledMoves: z
			.array(
				z.object({
					transactionId: id,
					sourceAccountId: id,
					version: z.number().int(),
				}),
			)
			.max(MAX_BULK_TRANSACTION_IDS)
			.optional(),
	}),
	selection.extend({ action: z.literal("set_cleared"), cleared: z.boolean() }),
	selection.extend({
		action: z.literal("set_review_status"),
		reviewStatus,
		reviewNote,
	}),
	selection.extend({
		action: z.literal("set_review_note"),
		reviewNote: z.string().nullable(),
	}),
	selection.extend({
		action: z.literal("set_reviewer"),
		reviewerId: nullableId,
	}),
	selection.extend({
		action: z.literal("set_attribution"),
		attributedUserId: nullableId,
	}),
	selection.extend({
		action: z.literal("set_goal_link"),
		splitIds: z.array(id).min(1).max(MAX_BULK_TRANSACTION_IDS).optional(),
		...goalLinkFields,
	}),
	selection.extend({ action: z.literal("set_memo"), memo }),
	selection.extend({
		action: z.literal("set_hidden"),
		isHidden: z.boolean(),
	}),
	selection.extend({
		action: z.literal("set_category"),
		categoryId: nullableId,
	}),
	selection.extend({
		action: z.literal("add_tags"),
		tagIds: tagIdList.min(1),
	}),
	selection.extend({
		action: z.literal("remove_tags"),
		tagIds: tagIdList.min(1),
	}),
]);
const cursorInput = z.tuple([day, z.number().int(), id]);

/**
 * How an update or delete treats reconciled rows:
 * - `protect_facts` (the Register): reconciled amounts, dates, accounts,
 *   splits and clearing can't change, and reconciled rows can't be deleted.
 * - `refuse` (`/api/v1`): no change at all to a reconciled row, or to a row
 *   whose transfer or split-transfer link is reconciled.
 * - `override` (`/api/v1` `allow_reconciled_override`): anything goes; a row
 *   that is uncleared or moved to another account stops being reconciled.
 */
export type ReconciledPolicy = "protect_facts" | "refuse" | "override";

export interface ReconciledOptions {
	/** Defaults to `protect_facts`. */
	reconciled?: ReconciledPolicy;
}

/** What `listForDeltaSync` narrows to; every field is optional. */
export interface DeltaSyncTransactionFilter
	extends Pick<
		Ledger.TransactionListFilter,
		"accountId" | "startDate" | "endDate" | "reviewStatus"
	> {
	/** Matches the row's Category or any of its split lines'. */
	categoryId?: string;
	/** Only rows whose **Budget Revision** moved past this one. */
	changedAfterRevision?: number;
}
const immediate = { behavior: "immediate" } as const;
const DTO_CHUNK_SIZE = 500;

function decodeCursor(cursor: string) {
	try {
		return cursorInput.parse(
			JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")),
		);
	} catch {
		throw new ServiceError(400, "Invalid pagination cursor");
	}
}

function entries(db: DbExecutor, budgetId: string, where?: SQL) {
	return db
		.select({
			...getTableColumns(transaction),
			accountName: financialAccount.name,
			payeeName: payee.name,
			categoryName: category.name,
		})
		.from(transaction)
		.innerJoin(financialAccount, eq(financialAccount.id, transaction.accountId))
		.leftJoin(payee, eq(payee.id, transaction.payeeId))
		.leftJoin(category, eq(category.id, transaction.categoryId))
		.where(and(eq(financialAccount.budgetId, budgetId), where));
}

type Entry = ReturnType<ReturnType<typeof entries>["all"]>[number];

/** The transaction, if it belongs to the Budget; otherwise 404. */
export function requireEntry(
	db: DbExecutor,
	budgetId: string,
	entryId: string,
) {
	const entry = entries(db, budgetId, eq(transaction.id, entryId)).get();
	if (!entry) throw new ServiceError(404, "Transaction not found");
	return entry;
}

function requireReciprocalCounterpart(entry: Entry, other?: Entry) {
	if (!other) throw new ServiceError(404, "Transaction not found");
	if (other.transferTransactionId !== entry.id || other.id === entry.id) {
		throw new ServiceError(409, "Invalid reciprocal transfer link");
	}
	return other;
}

function requireSplitCounterpart(
	rows: ReadonlyMap<string, Entry>,
	parentId: string,
	counterpartId: string,
) {
	const parent = rows.get(parentId);
	const leg = rows.get(counterpartId);
	if (
		!parent ||
		!leg ||
		counterpartId === parentId ||
		leg.transferTransactionId !== parentId
	) {
		throw new ServiceError(409, "Invalid reciprocal split transfer link");
	}
	return { parent, leg };
}

function requireSelectedEntries(
	db: DbExecutor,
	budgetId: string,
	ids: string[],
) {
	const rows = entries(db, budgetId, inArray(transaction.id, ids)).all();
	if (rows.length !== ids.length)
		throw new ServiceError(404, "Transaction not found");
	return rows;
}

function loadAffectedEntries(db: DbExecutor, budgetId: string, ids: string[]) {
	const rows = requireSelectedEntries(db, budgetId, ids);
	const splitLinks = db
		.select({
			parentId: transactionSplit.transactionId,
			counterpartId: transactionSplit.transferTransactionId,
		})
		.from(transactionSplit)
		.where(
			and(
				isNotNull(transactionSplit.transferTransactionId),
				or(
					inArray(transactionSplit.transactionId, ids),
					inArray(transactionSplit.transferTransactionId, ids),
				),
			),
		)
		.all();
	const splitTransferParentByCounterpart = new Map(
		splitLinks.flatMap(({ parentId, counterpartId }) =>
			counterpartId === null ? [] : [[counterpartId, parentId] as const],
		),
	);
	const splitTransferIds = new Set([
		...splitTransferParentByCounterpart.keys(),
		...splitTransferParentByCounterpart.values(),
	]);
	const byId = new Map(rows.map((row) => [row.id, row]));
	const missingIds = new Set<string>();
	for (const { id, transferTransactionId } of rows) {
		if (
			!splitTransferParentByCounterpart.has(id) &&
			transferTransactionId &&
			!byId.has(transferTransactionId)
		)
			missingIds.add(transferTransactionId);
	}
	if (missingIds.size) {
		for (const other of entries(
			db,
			budgetId,
			inArray(transaction.id, [...missingIds]),
		).all())
			byId.set(other.id, other);
	}
	const counterparts = new Map<string, Entry>();
	for (const row of rows) {
		if (
			!row.transferTransactionId ||
			counterparts.has(row.id) ||
			splitTransferParentByCounterpart.has(row.id)
		)
			continue;
		const other = requireReciprocalCounterpart(
			row,
			byId.get(row.transferTransactionId),
		);
		counterparts.set(row.id, other);
		counterparts.set(other.id, row);
	}
	return {
		rows,
		affected: [...byId.values()],
		counterparts,
		splitTransferIds,
		splitTransferParentByCounterpart,
	};
}

function deleteSelectedTransactions(
	db: LedgerDb,
	budgetId: string,
	ids: string[],
	confirmed: Ledger.ConfirmedSplitRemoval[] = [],
	options: ReconciledOptions = {},
) {
	return db.transaction((tx) => {
		deleteEntries(
			tx,
			budgetId,
			loadAffectedEntries(tx, budgetId, ids),
			confirmed,
			options,
		);
		return { ok: true as const, count: ids.length };
	}, immediate);
}

function deleteEntries(
	db: DbExecutor,
	budgetId: string,
	{
		affected,
		splitTransferParentByCounterpart,
	}: ReturnType<typeof loadAffectedEntries>,
	confirmed: Ledger.ConfirmedSplitRemoval[],
	{ reconciled: policy = "protect_facts" }: ReconciledOptions = {},
) {
	const byId = new Map(affected.map((row) => [row.id, row]));
	const deleteIds = new Set(byId.keys());
	const missingIds = new Set<string>();
	const unselectedParentIds = new Set<string>();
	for (const [counterpartId, parentId] of splitTransferParentByCounterpart) {
		if (!byId.has(parentId)) {
			missingIds.add(parentId);
			unselectedParentIds.add(parentId);
		}
		if (!byId.has(counterpartId)) {
			missingIds.add(counterpartId);
			deleteIds.add(counterpartId);
		}
	}
	if (missingIds.size > 0) {
		for (const row of entries(
			db,
			budgetId,
			inArray(transaction.id, [...missingIds]),
		).all())
			byId.set(row.id, row);
	}
	for (const [counterpartId, parentId] of splitTransferParentByCounterpart) {
		requireSplitCounterpart(byId, parentId, counterpartId);
	}
	requireOpenAccounts(
		db,
		budgetId,
		[...byId.values()].map((row) => row.accountId),
	);
	if (
		policy !== "override" &&
		[...byId.values()].some((row) => row.reconciled)
	) {
		throw new ReconciledTransactionError(
			"Cannot delete a reconciled transaction or change a reconciled parent split",
		);
	}

	const confirmedById = new Map(confirmed.map((line) => [line.splitId, line]));
	const removedSplitIds: string[] = [];
	const parentAmounts = new Map<string, Minor>();
	const splitGroups = splitsByEntry(db, [...unselectedParentIds]);
	for (const parentId of unselectedParentIds) {
		const parent = byId.get(parentId);
		const splits = splitGroups.get(parentId) ?? [];
		const removed: Ledger.TransactionSplitDto[] = [];
		let remainingTotal = 0n;
		for (const line of splits) {
			if (
				line.transferTransactionId &&
				deleteIds.has(line.transferTransactionId)
			)
				removed.push(line);
			else remainingTotal += BigInt(line.amount);
		}
		const deletesParent = removed.length === splits.length;
		for (const line of removed) {
			const confirmation = confirmedById.get(line.id);
			if (!confirmation)
				throw new ServiceError(
					409,
					"Confirm the changes to the parent split before deleting its transfer counterpart",
				);
			if (
				confirmation.amount !== line.amount ||
				confirmation.deletesParent !== deletesParent ||
				confirmation.parentAccountId !== parent?.accountId ||
				confirmation.parentDate !== parent.date
			)
				throw new ServiceError(
					409,
					"The split transfer deletion has changed; refresh the Register and confirm again",
				);
			removedSplitIds.push(line.id);
		}
		if (deletesParent) {
			deleteIds.add(parentId);
		} else {
			const amount = Number(remainingTotal);
			if (!isValidMinor(amount))
				throw new ServiceError(409, "Remaining split total is out of range");
			parentAmounts.set(parentId, amount);
		}
	}
	if (removedSplitIds.length !== confirmed.length) {
		throw new ServiceError(
			409,
			"The split transfer deletion has changed; review it and confirm again",
		);
	}
	if (removedSplitIds.length > 0) {
		db.delete(transactionSplit)
			.where(inArray(transactionSplit.id, removedSplitIds))
			.run();
	}
	for (const [parentId, amount] of parentAmounts)
		db.update(transaction)
			.set({ amount })
			.where(eq(transaction.id, parentId))
			.run();
	writeSyncTombstones(db, deleteIds);
	db.delete(transaction)
		.where(inArray(transaction.id, [...deleteIds]))
		.run();
}

const {
	createdAt: _createdAt,
	updatedAt: _updatedAt,
	...splitColumns
} = getTableColumns(transactionSplit);

const splitCounterpart = alias(transaction, "split_counterpart");
const linkedSplit = alias(transactionSplit, "linked_split");

function splitRows(
	db: DbExecutor,
	ids: string[],
): Ledger.TransactionSplitDto[] {
	if (!ids.length) return [];
	const rows = db
		.select({
			...splitColumns,
			categoryName: category.name,
			transferAccountId: splitCounterpart.accountId,
		})
		.from(transactionSplit)
		.leftJoin(category, eq(category.id, transactionSplit.categoryId))
		.leftJoin(
			splitCounterpart,
			eq(splitCounterpart.id, transactionSplit.transferTransactionId),
		)
		.where(inArray(transactionSplit.transactionId, ids))
		.orderBy(transactionSplit.createdAt, transactionSplit.id)
		.all();
	const tagsBySplit = loadTagsByOwnerId(
		db,
		"split",
		rows.map((row) => row.id),
	);
	return rows.map((row) => ({
		...row,
		tags: tagsBySplit.get(row.id) ?? [],
	}));
}

function splitsByEntry(db: DbExecutor, ids: string[]) {
	return groupSplitRows(splitRows(db, ids));
}

function groupSplitRows(splits: Ledger.TransactionSplitDto[]) {
	const splitMap = new Map<string, Ledger.TransactionSplitDto[]>();
	for (const split of splits) {
		const found = splitMap.get(split.transactionId);
		if (found) found.push(split);
		else splitMap.set(split.transactionId, [split]);
	}
	return splitMap;
}

function loadLinkedSplitEntries(
	db: DbExecutor,
	budgetId: string,
	{
		affected,
		splitTransferParentByCounterpart,
	}: ReturnType<typeof loadAffectedEntries>,
) {
	const byId = new Map(affected.map((row) => [row.id, row]));
	function includeLinkedRows(linkedIds: Iterable<string>) {
		const missing = [...new Set(linkedIds)].filter((id) => !byId.has(id));
		if (missing.length > 0) {
			for (const row of requireSelectedEntries(db, budgetId, missing))
				byId.set(row.id, row);
		}
	}

	// A split counterpart belongs to the entire parent split, including its siblings.
	includeLinkedRows(splitTransferParentByCounterpart.values());
	const splits = splitRows(db, [...byId.keys()]);
	includeLinkedRows(splits.flatMap((line) => line.transferTransactionId ?? []));
	return { byId, splits };
}

function requireUniqueMoveImports(
	db: DbExecutor,
	rows: Entry[],
	destinationAccountId: string,
) {
	const conflict =
		"Moving these transactions would duplicate an import reference in the destination account";
	// File-import ids and Bank Sync ids are each unique per account.
	const keys = [
		[transaction.importId, rows.flatMap((row) => row.importId ?? [])],
		[
			transaction.externalTransactionId,
			rows.flatMap((row) => row.externalTransactionId ?? []),
		],
	] as const;
	for (const [column, references] of keys) {
		if (!references.length) continue;
		if (new Set(references).size !== references.length)
			throw new ServiceError(409, conflict);
		const existing = db
			.select({ id: transaction.id })
			.from(transaction)
			.where(
				and(
					eq(transaction.accountId, destinationAccountId),
					inArray(column, references),
				),
			)
			.get();
		if (existing) throw new ServiceError(409, conflict);
	}
}

function moveEntries(
	db: DbExecutor,
	budgetId: string,
	selection: ReturnType<typeof loadAffectedEntries>,
	{
		destinationAccountId,
		confirmedReconciledMoves = [],
	}: Ledger.MoveTransactionsInput,
) {
	const { rows, counterparts } = selection;
	const confirmed = new Map(
		confirmedReconciledMoves.map((row) => [row.transactionId, row]),
	);
	for (const row of rows) {
		const confirmation = confirmed.get(row.id);
		if (
			confirmation &&
			(!row.reconciled ||
				confirmation.sourceAccountId !== row.accountId ||
				confirmation.version !== row.updatedAt.getTime())
		) {
			throw new ServiceError(
				409,
				"A reconciled transaction changed. Refresh the Register and confirm the move again.",
			);
		}
		if (row.reconciled && !confirmation) {
			throw new ServiceError(
				409,
				"Confirm moving the reconciled transactions in this selection",
			);
		}
	}
	const { byId, splits } = loadLinkedSplitEntries(db, budgetId, selection);
	const affected = [...byId.values()];
	if (affected.some((row) => !canMoveEntryKind(row.entryKind))) {
		throw new ServiceError(422, MOVE_ENTRY_KIND_FORBIDDEN);
	}
	const accounts = requireOpenAccounts(db, budgetId, [
		destinationAccountId,
		...affected.map((row) => row.accountId),
	]);
	const selected = new Set(rows.map((row) => row.id));
	const finalAccount = (row: Entry) =>
		accounts[selected.has(row.id) ? destinationAccountId : row.accountId];
	requireCategories(db, budgetId, [
		...affected.map((row) => row.categoryId),
		...splits.map((line) => line.categoryId),
	]);
	const splitParents = groupSplitRows(splits);
	for (const row of affected) {
		validateSplits(
			splitParents.get(row.id) ?? [],
			row.categoryId,
			Boolean(row.transferTransactionId),
			row.amount,
		);
	}
	function categoryAccountForMove(
		row: Entry,
		other: Entry,
		categoryId: string | null,
	) {
		const target = transferCategoryAccountId(
			finalAccount(row),
			finalAccount(other),
		);
		const isSelected = selected.has(row.id);
		if (
			isSelected !== selected.has(other.id) &&
			(isSelected ? other.reconciled : row.reconciled)
		) {
			throw new ServiceError(
				409,
				"Cannot move a transfer linked to an unselected reconciled transaction",
			);
		}
		if (target !== undefined)
			requireCrossBoundaryCategory(db, budgetId, categoryId);
		return target;
	}
	const categoryUpdatesByTransactionId = new Map<string, string | null>();
	for (const row of affected) {
		const other = counterparts.get(row.id);
		if (!other || categoryUpdatesByTransactionId.has(row.id)) continue;
		if (row.amount !== -other.amount || (row.categoryId && other.categoryId)) {
			throw new ServiceError(409, "Invalid paired transfer");
		}
		const categoryId = row.categoryId ?? other.categoryId;
		const categoryAccountId = categoryAccountForMove(row, other, categoryId);
		// Like a single transfer edit, a same-side transfer has no category.
		categoryUpdatesByTransactionId.set(
			row.id,
			categoryAccountId === finalAccount(row).id ? categoryId : null,
		);
		categoryUpdatesByTransactionId.set(
			other.id,
			categoryAccountId === finalAccount(other).id ? categoryId : null,
		);
	}
	for (const line of splits) {
		if (!line.transferTransactionId) continue;
		const { parent, leg } = requireSplitCounterpart(
			byId,
			line.transactionId,
			line.transferTransactionId,
		);
		if (
			parent.transferTransactionId ||
			splitParents.has(leg.id) ||
			categoryUpdatesByTransactionId.has(leg.id) ||
			leg.amount !== -line.amount
		) {
			throw new ServiceError(409, "Invalid split transfer");
		}
		const categoryAccountId = categoryAccountForMove(
			parent,
			leg,
			line.categoryId,
		);
		categoryUpdatesByTransactionId.set(
			leg.id,
			categoryAccountId === finalAccount(leg).id ? line.categoryId : null,
		);
	}
	if (
		!isMoveDestination(
			accounts[destinationAccountId],
			new Set(rows.map((row) => row.accountId)),
		)
	) {
		throw new ServiceError(
			422,
			"Select a destination different from every selected transaction's account",
		);
	}
	requireUniqueMoveImports(db, rows, destinationAccountId);
	// Reconciliation belongs to the old account's statement, not the moved row.
	db.update(transaction)
		.set({ accountId: destinationAccountId, reconciled: false })
		.where(inArray(transaction.id, [...selected]))
		.run();
	for (const row of affected) {
		const categoryId = categoryUpdatesByTransactionId.get(row.id);
		if (categoryId !== undefined && categoryId !== row.categoryId) {
			db.update(transaction)
				.set({ categoryId })
				.where(eq(transaction.id, row.id))
				.run();
		}
	}
}

function duplicateEntries(
	db: DbExecutor,
	budgetId: string,
	selection: ReturnType<typeof loadAffectedEntries>,
) {
	const { counterparts } = selection;
	const { byId, splits } = loadLinkedSplitEntries(db, budgetId, selection);
	const rows = [...byId.values()];
	const accounts = requireOpenAccounts(
		db,
		budgetId,
		rows.map((row) => row.accountId),
	);
	if (rows.some((row) => !canDuplicateEntryKind(row.entryKind))) {
		throw new ServiceError(422, DUPLICATE_ENTRY_KIND_FORBIDDEN);
	}

	// A historical category may have been deleted since the transfer posted.
	for (const row of rows) {
		const other = counterparts.get(row.id);
		if (
			other &&
			transferCategoryAccountId(
				accounts[row.accountId],
				accounts[other.accountId],
			) === row.accountId
		) {
			requireCrossBoundaryCategory(db, budgetId, row.categoryId);
		}
	}
	for (const line of splits) {
		if (!line.transferTransactionId) continue;
		const { parent, leg } = requireSplitCounterpart(
			byId,
			line.transactionId,
			line.transferTransactionId,
		);
		if (
			transferCategoryAccountId(
				accounts[parent.accountId],
				accounts[leg.accountId],
			) !== undefined
		) {
			requireCrossBoundaryCategory(db, budgetId, line.categoryId);
		}
	}

	const now = new Date();
	const date = getTodayInTimezone(requireBudget(db, budgetId).timezone, now);
	const newIds = new Map(rows.map(({ id }) => [id, generateId()]));
	function copyId(id: string) {
		const fresh = newIds.get(id);
		if (!fresh) throw new ServiceError(409, "Invalid transfer link");
		return fresh;
	}
	const tagsByEntry = loadTagsByOwnerId(db, "transaction", [...byId.keys()]);
	// A copy is new, visible activity, without clearing, review, or posting history.
	for (const row of rows) {
		const id = copyId(row.id);
		writeEntry(db, {
			id,
			accountId: row.accountId,
			date,
			amount: row.amount,
			payeeId: row.payeeId,
			categoryId: row.categoryId,
			memo: row.memo,
			attributedUserId: row.attributedUserId,
			...goalLinkColumns(linkUnlessArchived(db, row)),
			transferTransactionId: row.transferTransactionId
				? copyId(row.transferTransactionId)
				: null,
			reviewStatus: "needs_review",
		});
		const tags = tagsByEntry.get(row.id);
		if (tags?.length) {
			db.insert(transactionTag)
				.values(tags.map((tag) => ({ transactionId: id, tagId: tag.id })))
				.run();
		}
	}
	// Split lines are displayed by creation time then ID. Allocate IDs in order
	// so copies retain line positions even though they share a creation time.
	const splitIds = splits.map(() => generateId()).sort();
	for (const [index, line] of splits.entries()) {
		const id = splitIds[index];
		db.insert(transactionSplit)
			.values({
				id,
				transactionId: copyId(line.transactionId),
				categoryId: line.categoryId,
				payeeId: line.payeeId,
				transferTransactionId: line.transferTransactionId
					? copyId(line.transferTransactionId)
					: null,
				amount: line.amount,
				memo: line.memo,
				attributedUserId: line.attributedUserId,
				...goalLinkColumns(linkUnlessArchived(db, line)),
				createdAt: now,
				updatedAt: now,
			})
			.run();
		insertSplitTags(db, [{ id, tagIds: line.tags.map((tag) => tag.id) }]);
	}
}

function toDtos(
	db: DbExecutor,
	budgetId: string,
	rows: Entry[],
): Ledger.TransactionDto[] {
	const ids = rows.map((row) => row.id);
	const splitMap = splitsByEntry(db, ids);
	const tagMap = loadTagsByOwnerId(db, "transaction", ids);
	const attachmentCounts = new Map(
		ids.length === 0
			? []
			: db
					.select({
						transactionId: transactionAttachment.transactionId,
						count: sql<number>`count(*)`,
					})
					.from(transactionAttachment)
					.where(
						and(
							eq(transactionAttachment.budgetId, budgetId),
							inArray(transactionAttachment.transactionId, ids),
						),
					)
					.groupBy(transactionAttachment.transactionId)
					.all()
					.map(({ transactionId, count }) => [transactionId, count]),
	);
	const parentLinks = rows.some((row) => row.transferTransactionId)
		? db
				.select({
					counterpartId: linkedSplit.transferTransactionId,
					id: transaction.id,
					accountId: transaction.accountId,
					accountName: financialAccount.name,
					date: transaction.date,
					splitId: linkedSplit.id,
					splitMemo: linkedSplit.memo,
					// Match the createdAt/id order of splitRows in the parent Register.
					splitPosition: sql<number>`(select count(*) from ${transactionSplit}
						where ${transactionSplit.transactionId} = ${transaction.id}
						and (${transactionSplit.createdAt}, ${transactionSplit.id}) <= (${linkedSplit.createdAt}, ${linkedSplit.id}))`,
					splitCount: sql<number>`(select count(*) from ${transactionSplit} where ${transactionSplit.transactionId} = ${transaction.id})`,
				})
				.from(linkedSplit)
				.innerJoin(transaction, eq(transaction.id, linkedSplit.transactionId))
				.innerJoin(
					financialAccount,
					eq(financialAccount.id, transaction.accountId),
				)
				.where(
					and(
						eq(financialAccount.budgetId, budgetId),
						inArray(linkedSplit.transferTransactionId, ids),
					),
				)
				.all()
		: [];
	const parents = new Map(
		parentLinks.map(({ counterpartId, ...parent }) => [counterpartId, parent]),
	);
	return rows.map(
		({
			createdAt: _created,
			updatedAt,
			// Server-only: what Unmatch restores.
			matchedPreviousSnapshot: _matchSnapshot,
			// Server-only: what Unlink restores, and its no-re-pair marker.
			transferPairSnapshot: _pairSnapshot,
			transferPairUnlinked: _pairUnlinked,
			// Delta Sync metadata (ADR-0008), not part of the Register's row.
			updatedRevision: _revision,
			...row
		}) => ({
			...row,
			reconciliationVersion: row.reconciled ? updatedAt.getTime() : undefined,
			splitTransferParent: parents.get(row.id),
			attachmentCount: attachmentCounts.get(row.id) ?? 0,
			tags: tagMap.get(row.id) ?? [],
			splits: splitMap.get(row.id) ?? [],
		}),
	);
}

function writeEntry(
	db: DbExecutor,
	values: typeof transaction.$inferInsert,
	previous?: Entry,
) {
	if (!previous) return db.insert(transaction).values(values).run();
	const {
		id,
		originalStatement: _immutableOriginalStatement,
		...changes
	} = values;
	const where = eq(transaction.id, id);
	return db.update(transaction).set(changes).where(where).run();
}

function validateSplits(
	splits: { amount: number }[],
	categoryId: string | null,
	isTransfer: boolean,
	amount: number,
) {
	if (!splits.length) return;
	if (isTransfer)
		throw new ServiceError(400, "Cannot combine transfers and splits");
	if (categoryId !== null)
		throw new ServiceError(400, "Parent categoryId must be null for splits");
	const sum = splits.reduce((total, split) => total + BigInt(split.amount), 0n);
	if (sum !== BigInt(amount))
		throw new ServiceError(400, "Split amounts must equal amount");
}

/** Whether a draft leaves the line's Goal link as it is. */
function keepsGoalLink(draft: GoalLinkFields, line: GoalLinkFields) {
	if (draft.goalId === undefined && draft.goalLinkKind === undefined)
		return true;
	const link = goalLinkColumns(goalLinkOf(line));
	return (
		draft.goalId === link.goalId && draft.goalLinkKind === link.goalLinkKind
	);
}

function sameSplitDrafts(
	existing: Ledger.TransactionSplitDto[],
	drafts: Ledger.SplitDraft[],
	legacy: boolean,
) {
	const byId = new Map(existing.map((line) => [line.id, line]));
	return (
		existing.length === drafts.length &&
		drafts.every((draft, index) => {
			const line = legacy ? existing[index] : byId.get(draft.id ?? "");
			if (!line) return false;
			byId.delete(line.id);
			const tagIds = new Set(draft.tagIds ?? []);
			return (
				(draft.categoryId ?? null) === line.categoryId &&
				(draft.payeeId === undefined || draft.payeeId === line.payeeId) &&
				(draft.transferAccountId === undefined ||
					draft.transferAccountId === line.transferAccountId) &&
				(draft.attributedUserId === undefined ||
					draft.attributedUserId === (line.attributedUserId ?? null)) &&
				keepsGoalLink(draft, line) &&
				draft.amount === line.amount &&
				(draft.memo?.trim() || null) === (line.memo?.trim() || null) &&
				tagIds.size === line.tags.length &&
				line.tags.every(({ id }) => tagIds.has(id))
			);
		})
	);
}

function saveSplits(
	db: DbExecutor,
	budgetId: string,
	parent: Pick<
		Entry,
		"id" | "accountId" | "date" | "scheduledTransactionId"
	> & {
		/** Before this save; absent for a new row. */
		previous?: { accountId: string; date: string };
		/** The parent's Member Attribution now, and before this save. */
		attributedUserId: string | null;
		previousAttributedUserId: string | null;
		/** The link an unsplit transaction leaves to the lines it is split into. */
		goalLink: GoalLink | null;
	},
	previous: Ledger.TransactionSplitDto[],
	drafts: Ledger.SplitDraft[] | undefined,
	allowReconciled = false,
) {
	const before = new Map(previous.map((line) => [line.id, line]));
	const visited = new Set<string>();
	const lines = (drafts ?? previous).map((line) => {
		if (line.id) {
			if (!before.has(line.id) || visited.has(line.id)) {
				throw new ServiceError(
					400,
					"Split line IDs must be distinct and belong to this transaction",
				);
			}
			visited.add(line.id);
		}
		const old = line.id ? before.get(line.id) : undefined;
		// An explicit value (null is Shared) is an override; otherwise a line
		// keeps its own, or follows the parent when it still inherited it.
		const lineAttribution =
			"attributedUserId" in line && line.attributedUserId !== undefined
				? line.attributedUserId
				: old
					? old.attributedUserId === parent.previousAttributedUserId
						? parent.attributedUserId
						: old.attributedUserId
					: parent.attributedUserId;
		requireAttributionMember(db, budgetId, lineAttribution);
		return {
			...line,
			attributedUserId: lineAttribution,
			goalLink: resolveGoalLink(
				line,
				old ?? goalLinkColumns(carriedGoalLink(parent.goalLink, line.amount)),
			),
			id: line.id ?? generateId(),
			categoryId: line.categoryId ?? null,
			payeeId:
				line.payeeId === undefined ? (old?.payeeId ?? null) : line.payeeId,
			transferAccountId:
				line.transferAccountId === undefined
					? (old?.transferAccountId ?? null)
					: line.transferAccountId,
			oldCounterpartId: old?.transferTransactionId,
		};
	});
	requireGoalLinks(
		db,
		budgetId,
		lines.map(({ id, amount, goalLink }) => ({
			amount,
			link: goalLink,
			current: before.get(id) ?? goalLinkColumns(parent.goalLink),
		})),
	);
	const previousCounterpartIds = previous.flatMap((line) =>
		line.transferTransactionId ? [line.transferTransactionId] : [],
	);
	const oldCounterparts = previousCounterpartIds.length
		? entries(
				db,
				budgetId,
				inArray(transaction.id, previousCounterpartIds),
			).all()
		: [];
	if (
		oldCounterparts.length !== previousCounterpartIds.length ||
		oldCounterparts.some((leg) => leg.transferTransactionId !== parent.id)
	) {
		throw new ServiceError(409, "Invalid reciprocal split transfer link");
	}
	const remaining = new Map(oldCounterparts.map((leg) => [leg.id, leg]));
	const accounts = requireOpenAccounts(db, budgetId, [
		parent.accountId,
		...oldCounterparts.map((leg) => leg.accountId),
		...lines.map((line) => line.transferAccountId),
	]);
	const payees = new PayeeService(db);
	const replacements = lines.map((line) => {
		const destination = line.transferAccountId
			? accounts[line.transferAccountId]
			: undefined;
		let counterpartId: string | null = null;
		if (destination) {
			const categoryAccountId = transferCategoryAccountId(
				accounts[parent.accountId],
				destination,
			);
			if (categoryAccountId !== undefined)
				requireCrossBoundaryCategory(db, budgetId, line.categoryId);
			const prior = line.oldCounterpartId
				? remaining.get(line.oldCounterpartId)
				: undefined;
			const retained = prior?.accountId === destination.id ? prior : undefined;
			if (retained) remaining.delete(retained.id);
			counterpartId = saveCounterpart(db, {
				leg: { ...parent, amount: line.amount },
				counterpart: retained,
				destination,
				categoryId:
					categoryAccountId === destination.id ? line.categoryId : null,
				newLeg: {
					memo: line.memo,
					cleared: destination.type === "cash",
					scheduledTransactionId: parent.scheduledTransactionId,
				},
				allowReconciled,
			});
		}
		return {
			id: line.id,
			transactionId: parent.id,
			categoryId: line.categoryId,
			payeeId: payees.resolveTransactionPayee(budgetId, line),
			transferTransactionId: counterpartId,
			amount: line.amount,
			memo: line.memo,
			attributedUserId: line.attributedUserId,
			...goalLinkColumns(line.goalLink),
			tagIds: "tagIds" in line ? (line.tagIds ?? []) : [],
		};
	});
	if (drafts !== undefined) {
		db.delete(transactionSplit)
			.where(eq(transactionSplit.transactionId, parent.id))
			.run();
		if (replacements.length) {
			db.insert(transactionSplit)
				.values(replacements.map(({ tagIds: _tagIds, ...line }) => line))
				.run();
			insertSplitTags(db, replacements);
		}
	}
	removeCounterparts(db, parent.id, [...remaining.values()], {
		allowReconciled,
	});
}

export function requireReviewer(
	db: DbExecutor,
	budgetId: string,
	reviewerId: string | null | undefined,
) {
	if (!reviewerId) return;
	const member = db
		.select({ role: budgetMember.role })
		.from(budgetMember)
		.where(
			and(
				eq(budgetMember.budgetId, budgetId),
				eq(budgetMember.userId, reviewerId),
			),
		)
		.get();
	if (!member) throw new ServiceError(404, "Reviewer not found");
	if (member.role === "viewer") {
		throw new ServiceError(
			422,
			"Viewer members cannot be assigned as reviewer",
		);
	}
}

/**
 * Refuses any change to `row` when it, its transfer's other side, its split
 * parent or one of its split-transfer legs is reconciled.
 */
function refuseReconciledLinks(db: DbExecutor, budgetId: string, row: Entry) {
	const legIds = db
		.select({ id: transactionSplit.transferTransactionId })
		.from(transactionSplit)
		.where(
			and(
				eq(transactionSplit.transactionId, row.id),
				isNotNull(transactionSplit.transferTransactionId),
			),
		)
		.all()
		.flatMap(({ id }) => id ?? []);
	const linkedIds = row.transferTransactionId
		? [...legIds, row.transferTransactionId]
		: legIds;
	const linkedReconciled =
		linkedIds.length > 0 &&
		entries(db, budgetId, inArray(transaction.id, linkedIds))
			.all()
			.some((linked) => linked.reconciled);
	if (row.reconciled || linkedReconciled) {
		throw new ReconciledTransactionError(
			"Cannot change a reconciled transaction or one linked to it",
		);
	}
}

const SPECIAL_ENTRY_HIDE_FORBIDDEN =
	"Opening balance and reconciliation adjustment transactions cannot be hidden";

function saveEntry(
	db: DbExecutor,
	budgetId: string,
	input: Partial<Ledger.CreateTransactionInput>,
	current?: Entry,
	other?: Entry,
	isSplitCounterpart = false,
	allowReconciled = false,
) {
	const accountId = input.accountId ?? current?.accountId;
	const date = input.date ?? current?.date;
	const amount = input.amount ?? current?.amount;
	if (!accountId || !date || amount === undefined)
		throw new ServiceError(400, "Incomplete transaction");
	const oldDestination = other?.accountId ?? null;
	const { transferAccountId = oldDestination } = input;
	const accounts = requireOpenAccounts(db, budgetId, [
		current?.accountId,
		oldDestination,
		accountId,
		transferAccountId,
	]);
	const destination = transferAccountId
		? accounts[transferAccountId]
		: undefined;
	const categoryAccountId = destination
		? transferCategoryAccountId(accounts[accountId], destination)
		: accountId;
	const structuralEdit =
		!current ||
		current.accountId !== accountId ||
		current.amount !== amount ||
		current.date !== date ||
		transferAccountId !== oldDestination;
	const previousSplits = current ? splitRows(db, [current.id]) : [];
	let replacementSplits = input.splits;
	if (replacementSplits?.length && previousSplits.length) {
		// Older clients can still save metadata with an unchanged, unkeyed split draft.
		const legacy =
			previousSplits.some(
				(line) => line.transferTransactionId || line.payeeId,
			) &&
			replacementSplits.every(
				(line) =>
					line.id === undefined &&
					line.transferAccountId === undefined &&
					line.payeeId === undefined,
			);
		if (sameSplitDrafts(previousSplits, replacementSplits, legacy)) {
			replacementSplits = undefined;
		} else if (legacy) {
			throw new ServiceError(409, "Reload the split before editing its lines");
		}
	}
	if (
		isSplitCounterpart &&
		current &&
		(structuralEdit ||
			replacementSplits !== undefined ||
			(input.categoryId !== undefined &&
				input.categoryId !== current.categoryId))
	) {
		throw new ServiceError(
			409,
			"Change split transfer amounts and structure from the parent transaction",
		);
	}
	if (
		!allowReconciled &&
		current?.reconciled &&
		(structuralEdit ||
			input.cleared === false ||
			replacementSplits !== undefined)
	) {
		throw new ReconciledTransactionError(
			"Cannot change reconciled transaction facts",
		);
	}
	const entryId = current?.id ?? generateId();
	const posting = { id: entryId, accountId, date, amount };
	const leg = { ...posting, previous: current };
	// Before Category validation, so a reconciled counterpart answers 409 first.
	requireCounterpartUnlocked(other, leg, transferAccountId, allowReconciled);
	if (
		current &&
		current.entryKind !== "normal" &&
		input.isHidden !== undefined
	) {
		throw new ServiceError(422, SPECIAL_ENTRY_HIDE_FORBIDDEN);
	}
	const splits = replacementSplits ?? previousSplits;
	let previousCategory = current?.categoryId;
	if (destination) previousCategory ??= other?.categoryId;
	else if (splits.length) previousCategory = null;
	const { categoryId = previousCategory ?? null } = input;
	const splitCategories = splits.map((split) => split.categoryId ?? null);
	requireCategories(db, budgetId, [categoryId, ...splitCategories]);
	const allRequestedTagIds = [
		...(input.tagIds ?? []),
		...(replacementSplits?.flatMap((s) => s.tagIds ?? []) ?? []),
	];
	requireTags(db, budgetId, allRequestedTagIds);
	validateSplits(splits, categoryId, Boolean(destination), amount);
	if (destination && categoryAccountId !== undefined) {
		requireCrossBoundaryCategory(db, budgetId, categoryId);
	}

	const requestedGoalLink = resolveGoalLink(input, current);
	if (splits.length && input.goalId) {
		throw new ServiceError(
			422,
			"Link the split lines to a Goal instead of the split transaction",
		);
	}
	// Splitting a linked transaction leaves its link to the lines (`saveSplits`).
	const goalLink = splits.length ? null : requestedGoalLink;
	requireGoalLinks(db, budgetId, [{ amount, link: goalLink, current }]);

	const normalizedReviewNote = normalizeOptionalText(input.reviewNote);
	const isProtectedEntry = Boolean(current && current.entryKind !== "normal");
	if (isProtectedEntry) {
		if (input.reviewStatus === "needs_review") {
			throw new ServiceError(
				422,
				"Opening and adjustment transactions cannot be marked as needs review",
			);
		}
		if (normalizedReviewNote !== undefined && normalizedReviewNote !== null) {
			throw new ServiceError(
				422,
				"Opening and adjustment transactions cannot have a review note",
			);
		}
		if (input.reviewerId !== undefined && input.reviewerId !== null) {
			throw new ServiceError(
				422,
				"Opening and adjustment transactions cannot be assigned a reviewer",
			);
		}
	}
	if (input.reviewerId !== undefined) {
		requireReviewer(db, budgetId, input.reviewerId);
	}
	requireAttributionMember(db, budgetId, input.attributedUserId);
	// A new row inherits its account's Member Attribution; an edit keeps its own.
	const nextAttributedUserId =
		input.attributedUserId !== undefined
			? input.attributedUserId
			: current
				? current.attributedUserId
				: (accounts[accountId].attributedUserId ?? null);

	const payees = new PayeeService(db);
	const payeeId = payees.resolveTransactionPayee(budgetId, input);
	const {
		memo = current?.memo,
		originalStatement,
		cleared,
		isHidden = current?.isHidden,
	} = input;
	// A new manual entry is Reviewed unless it still needs a Category and the
	// Budget flags uncategorized rows, or the caller explicitly flagged/assigned
	// it; edits never re-decide.
	const policy =
		current || isSplitCounterpart ? undefined : loadReviewPolicy(db, budgetId);
	const rowAttributedReviewerId =
		current || isSplitCounterpart
			? null
			: attributedReviewerId(db, budgetId, nextAttributedUserId);
	const newEntryReview = policy
		? decideNewRowReview(policy, {
				origin: "manual",
				uncategorized:
					Boolean(accounts[accountId].onBudget) &&
					categoryId === null &&
					!destination &&
					splits.length === 0,
				attributedReviewerId: rowAttributedReviewerId,
			})
		: undefined;
	const explicitlyAssignedOnCreate =
		!current &&
		!isSplitCounterpart &&
		input.reviewerId !== undefined &&
		input.reviewerId !== null;
	const nextReviewStatus =
		input.reviewStatus ??
		current?.reviewStatus ??
		(explicitlyAssignedOnCreate
			? "needs_review"
			: newEntryReview?.reviewStatus) ??
		"reviewed";
	const nextReviewerId =
		input.reviewerId !== undefined
			? input.reviewerId
			: current
				? // A Reviewed row keeps its reviewer; back in the queue it can't be
					// assigned to someone who is no longer an Owner or Editor.
					nextReviewStatus === "needs_review"
					? eligibleReviewerId(db, budgetId, current.reviewerId)
					: current.reviewerId
				: nextReviewStatus === "needs_review" &&
						policy?.autoAssignReviewerFromAttribution
					? rowAttributedReviewerId
					: null;
	const nextReviewNote =
		input.reviewStatus === "reviewed" ||
		(!current && nextReviewStatus === "reviewed")
			? null
			: normalizedReviewNote !== undefined
				? normalizedReviewNote
				: (current?.reviewNote ?? null);
	// An override can unclear or move a reconciled row; it isn't reconciled then.
	const leavesReconciliation =
		current?.reconciled &&
		(cleared === false || accountId !== current.accountId);
	const metadata = {
		...(leavesReconciliation ? { reconciled: false } : {}),
		payeeId,
		memo,
		...(current ? {} : { originalStatement: originalStatement ?? null }),
		cleared,
		reviewStatus: nextReviewStatus,
		reviewerId: nextReviewerId,
		reviewNote: nextReviewNote,
		attributedUserId: nextAttributedUserId,
		...goalLinkColumns(goalLink),
		isHidden,
	};
	const otherId = destination
		? saveCounterpart(db, {
				leg,
				counterpart: other,
				destination,
				categoryId: categoryAccountId === destination.id ? categoryId : null,
				newLeg: {
					memo,
					reviewStatus: nextReviewStatus,
					reviewerId: nextReviewerId,
					reviewNote: nextReviewNote,
					isHidden,
				},
				allowReconciled,
			})
		: null;
	const link = {
		categoryId: categoryAccountId === accountId ? categoryId : null,
		transferTransactionId: isSplitCounterpart
			? current?.transferTransactionId
			: otherId,
	};
	writeEntry(db, { ...posting, ...metadata, ...link }, current);
	if (other && !destination)
		removeCounterparts(db, entryId, [other], { allowReconciled });

	if (input.tagIds !== undefined) {
		if (current) {
			db.delete(transactionTag)
				.where(eq(transactionTag.transactionId, entryId))
				.run();
		}
		const distinctTags = [...new Set(input.tagIds)];
		if (distinctTags.length > 0) {
			db.insert(transactionTag)
				.values(
					distinctTags.map((tagId) => ({ transactionId: entryId, tagId })),
				)
				.run();
		}
	}

	if (
		replacementSplits !== undefined ||
		(structuralEdit && previousSplits.length)
	) {
		saveSplits(
			db,
			budgetId,
			{
				id: entryId,
				accountId,
				previous: current,
				date,
				scheduledTransactionId: current?.scheduledTransactionId ?? null,
				attributedUserId: nextAttributedUserId,
				previousAttributedUserId: current?.attributedUserId ?? null,
				goalLink: requestedGoalLink,
			},
			previousSplits,
			replacementSplits,
			allowReconciled,
		);
	}
	if (current && replacementSplits === undefined) {
		propagateAttributionToInheritedSplits(
			db,
			entryId,
			current.attributedUserId,
			nextAttributedUserId,
		);
	}
	const savedPayeeId = payeeId === undefined ? current?.payeeId : payeeId;
	const payeeChanged = Boolean(current) && savedPayeeId !== current?.payeeId;
	if (
		!current ||
		payeeChanged ||
		link.categoryId !== current.categoryId ||
		(nextReviewStatus === "reviewed" && current.reviewStatus !== "reviewed")
	) {
		if (savedPayeeId) payees.relearnCategory(budgetId, savedPayeeId);
		// The edited transaction may have been one of the old Payee's habits.
		if (payeeChanged && current?.payeeId)
			payees.relearnCategory(budgetId, current.payeeId);
	}
	return entryId;
}

/**
 * The register's create inside the caller's write transaction (same hooks as
 * `TransactionService.create`; the caller checks the actor's role).
 */
export function createTransactionEntry(
	db: DbExecutor,
	budgetId: string,
	draft: Ledger.CreateTransactionInput,
): Ledger.TransactionDto {
	const entryId = saveEntry(db, budgetId, ledgerInput(createInput, draft));
	return toDtos(db, budgetId, [requireEntry(db, budgetId, entryId)])[0];
}

function setBulkCategory(
	db: DbExecutor,
	budgetId: string,
	categoryId: string | null,
	{ affected, counterparts }: ReturnType<typeof loadAffectedEntries>,
	accounts: ReturnType<typeof requireOpenAccounts>,
	splits: ReturnType<typeof splitsByEntry>,
) {
	const splitCategories = [...splits.values()].flatMap((rows) =>
		rows.map((split) => split.categoryId),
	);
	requireCategories(db, budgetId, [categoryId, ...splitCategories]);
	const updates = new Map<string | null, string[]>();
	let hasCrossBoundaryTransfer = false;
	for (const row of affected) {
		const other = counterparts.get(row.id);
		validateSplits(
			splits.get(row.id) ?? [],
			categoryId,
			Boolean(other),
			row.amount,
		);
		const categoryAccountId = other
			? transferCategoryAccountId(
					accounts[row.accountId],
					accounts[other.accountId],
				)
			: row.accountId;
		if (other && categoryAccountId !== undefined) {
			hasCrossBoundaryTransfer = true;
		}
		const target = categoryAccountId === row.accountId ? categoryId : null;
		const ids = updates.get(target);
		if (ids) ids.push(row.id);
		else updates.set(target, [row.id]);
	}
	if (hasCrossBoundaryTransfer) {
		requireCrossBoundaryCategory(db, budgetId, categoryId);
	}
	for (const [target, ids] of updates)
		db.update(transaction)
			.set({ categoryId: target })
			.where(inArray(transaction.id, ids))
			.run();
}

/**
 * Links or unlinks a selection. A split transaction holds its links on its
 * lines, so all of them change; `splitIds` narrows the change to those lines.
 */
function setBulkGoalLink(
	db: DbExecutor,
	budgetId: string,
	input: Extract<Ledger.BulkTransactionInput, { action: "set_goal_link" }>,
	rows: Entry[],
	splits: ReturnType<typeof splitsByEntry>,
) {
	requireGoalLinkMode(db, budgetId);
	if (input.goalId === undefined && input.goalLinkKind === undefined) {
		throw new ServiceError(422, "Provide goalId and goalLinkKind");
	}
	const link = resolveGoalLink(input);
	const lines = rows.flatMap((row) => splits.get(row.id) ?? []);
	const requested = input.splitIds && new Set(input.splitIds);
	const targetLines = requested
		? lines.filter((line) => requested.has(line.id))
		: lines;
	if (requested && targetLines.length !== requested.size) {
		throw new ServiceError(404, "Split line not found");
	}
	const targetRows = requested ? [] : rows.filter((row) => !splits.has(row.id));
	requireGoalLinks(
		db,
		budgetId,
		[...targetRows, ...targetLines].map((current) => ({
			amount: current.amount,
			link,
			current,
		})),
	);
	const columns = goalLinkColumns(link);
	db.update(transaction)
		.set(columns)
		.where(
			inArray(
				transaction.id,
				targetRows.map((row) => row.id),
			),
		)
		.run();
	db.update(transactionSplit)
		.set(columns)
		.where(
			inArray(
				transactionSplit.id,
				targetLines.map((line) => line.id),
			),
		)
		.run();
}

export class TransactionService {
	constructor(private readonly db: LedgerDb) {}

	getById(budgetId: string, transactionId: string): Ledger.TransactionDto {
		return toDtos(this.db, budgetId, [
			requireEntry(this.db, budgetId, transactionId),
		])[0];
	}

	list(
		budgetId: string,
		draft: Ledger.TransactionListFilter = {},
	): Ledger.TransactionListResponse {
		const f = ledgerInput(filterInput, draft);
		const { accountId, categoryId, payeeId, startDate, endDate } = f;
		if (startDate && endDate && startDate > endDate)
			throw new ServiceError(400, "startDate cannot be after endDate");
		const cursor = f.cursor ? decodeCursor(f.cursor) : undefined;
		const limit = Math.min(f.limit ?? 50, 200);
		const term = f.search?.trim();
		const splitMatch = (condition: SQL) => sql`exists (
			select 1 from ${transactionSplit} left join ${category} on ${category.id} = ${transactionSplit.categoryId}
			where ${transactionSplit.transactionId} = ${transaction.id} and ${condition}
		)`;
		const contains = (column: SQLWrapper) =>
			sql`instr(lower(${column}), lower(${term})) > 0`;
		const filterCategoryIds = [
			...new Set([
				...(categoryId ? [categoryId] : []),
				...(f.categoryIds ?? []),
			]),
		];
		const categoryMatch =
			filterCategoryIds.length > 0
				? or(
						inArray(transaction.categoryId, filterCategoryIds),
						splitMatch(inArray(transactionSplit.categoryId, filterCategoryIds)),
					)
				: undefined;
		const uncategorizedPred = sql`(
			(
				${transaction.categoryId} is null
				and ${transaction.transferTransactionId} is null
				and not exists (
					select 1 from ${transactionSplit}
					where ${transactionSplit.transactionId} = ${transaction.id}
				)
			)
			or exists (
				select 1 from ${transactionSplit}
				where ${transactionSplit.transactionId} = ${transaction.id}
					and ${transactionSplit.categoryId} is null
					and ${transactionSplit.transferTransactionId} is null
			)
		)`;
		const uncategorizedMatch =
			f.uncategorized === undefined
				? undefined
				: f.uncategorized
					? uncategorizedPred
					: sql`not ${uncategorizedPred}`;
		// Matches the Payee reference counts, which include split-line Payees.
		const payeeMatch =
			payeeId &&
			or(
				eq(transaction.payeeId, payeeId),
				splitMatch(eq(transactionSplit.payeeId, payeeId)),
			);
		const splitSearch = or(
			contains(category.name),
			contains(transactionSplit.memo),
		);
		const accountName = financialAccount.name;
		const {
			memo,
			originalStatement,
			date,
			createdAt,
			id: entryId,
		} = transaction;
		const searchable = [
			payee.name,
			originalStatement,
			memo,
			accountName,
			category.name,
			transaction.reviewNote,
		];
		const search = term
			? or(...searchable.map(contains), splitMatch(sql`(${splitSearch})`))
			: undefined;
		const cursorMatch =
			cursor &&
			sql`(${date}, ${createdAt}, ${entryId}) < (${cursor[0]}, ${cursor[1]}, ${cursor[2]})`;
		const filterTagIds = f.tagIds ? [...new Set(f.tagIds)] : [];
		const hasTag = (tagId: string) =>
			sql`(exists (
				select 1 from ${transactionTag}
				where ${transactionTag.transactionId} = ${transaction.id}
					and ${transactionTag.tagId} = ${tagId}
			) or exists (
				select 1 from ${transactionSplit}
				inner join ${transactionSplitTag} on ${transactionSplitTag.splitId} = ${transactionSplit.id}
				where ${transactionSplit.transactionId} = ${transaction.id}
					and ${transactionSplitTag.tagId} = ${tagId}
			))`;
		const hasAnyTag = (tagIds: string[]) =>
			sql`(exists (
				select 1 from ${transactionTag}
				where ${transactionTag.transactionId} = ${transaction.id}
					and ${inArray(transactionTag.tagId, tagIds)}
			) or exists (
				select 1 from ${transactionSplit}
				inner join ${transactionSplitTag} on ${transactionSplitTag.splitId} = ${transactionSplit.id}
				where ${transactionSplit.transactionId} = ${transaction.id}
					and ${inArray(transactionSplitTag.tagId, tagIds)}
			))`;
		const tagFilterMode = f.tagFilterMode ?? "any";
		const tagMatch =
			filterTagIds.length === 0
				? undefined
				: tagFilterMode === "all"
					? and(...filterTagIds.map((tagId) => hasTag(tagId)))
					: tagFilterMode === "exclude"
						? sql`not ${hasAnyTag(filterTagIds)}`
						: hasAnyTag(filterTagIds);
		const attachmentMatch =
			f.hasAttachments === undefined
				? undefined
				: sql`${f.hasAttachments ? sql`` : sql`not `}exists (
					select 1 from ${transactionAttachment}
					where ${transactionAttachment.transactionId} = ${transaction.id}
				)`;
		const {
			cleared,
			reviewStatus: statusFilter,
			reconciled,
			isHidden,
			onBudget,
			entryKind,
		} = f;
		const baseWhere = and(
			accountId ? eq(transaction.accountId, accountId) : undefined,
			onBudget === undefined
				? undefined
				: eq(financialAccount.onBudget, onBudget),
			entryKind === undefined
				? undefined
				: eq(transaction.entryKind, entryKind),
			f.transactionId ? eq(entryId, f.transactionId) : undefined,
			payeeMatch || undefined,
			startDate ? gte(date, startDate) : undefined,
			endDate ? lte(date, endDate) : undefined,
			cleared === undefined ? undefined : eq(transaction.cleared, cleared),
			statusFilter === undefined
				? undefined
				: eq(transaction.reviewStatus, statusFilter),
			f.reviewerId === undefined
				? undefined
				: f.reviewerId === UNASSIGNED_REVIEWER_FILTER
					? isNull(transaction.reviewerId)
					: eq(transaction.reviewerId, f.reviewerId),
			f.attributedUserId === undefined
				? undefined
				: f.attributedUserId === SHARED_ATTRIBUTION_FILTER
					? or(
							isNull(transaction.attributedUserId),
							splitMatch(isNull(transactionSplit.attributedUserId)),
						)
					: or(
							eq(transaction.attributedUserId, f.attributedUserId),
							splitMatch(
								eq(transactionSplit.attributedUserId, f.attributedUserId),
							),
						),
			f.goalId === undefined
				? undefined
				: or(
						eq(transaction.goalId, f.goalId),
						splitMatch(eq(transactionSplit.goalId, f.goalId)),
					),
			reconciled === undefined
				? undefined
				: eq(transaction.reconciled, reconciled),
			categoryMatch || undefined,
			uncategorizedMatch,
			tagMatch || undefined,
			attachmentMatch,
			search || undefined,
		);
		const where = and(
			baseWhere,
			isHidden === undefined ? undefined : eq(transaction.isHidden, isHidden),
			cursorMatch,
		);
		const hiddenRow = this.db
			.select({ count: sql<number>`count(*)` })
			.from(transaction)
			.innerJoin(
				financialAccount,
				eq(financialAccount.id, transaction.accountId),
			)
			.leftJoin(payee, eq(payee.id, transaction.payeeId))
			.leftJoin(category, eq(category.id, transaction.categoryId))
			.where(
				and(
					eq(financialAccount.budgetId, budgetId),
					baseWhere,
					eq(transaction.isHidden, true),
				),
			)
			.get();
		const rows = entries(this.db, budgetId, where)
			.orderBy(desc(date), desc(createdAt), desc(entryId))
			.limit(limit + 1)
			.all();
		const page = rows.slice(0, limit);
		const last = page[page.length - 1];
		const key = last && [last.date, last.createdAt.getTime(), last.id];
		const nextCursor =
			rows.length > limit
				? Buffer.from(JSON.stringify(key)).toString("base64url")
				: null;
		return {
			transactions: toDtos(this.db, budgetId, page),
			nextCursor,
			hiddenCount: hiddenRow?.count ?? 0,
		};
	}

	/**
	 * Every matching row, newest first and unpaged, for Delta Sync readers
	 * that need the whole set under one **Budget Revision**. A split-line or
	 * Tag edit counts as a change to its transaction (the revision triggers
	 * stamp the parent).
	 */
	listForDeltaSync(
		budgetId: string,
		filter: DeltaSyncTransactionFilter = {},
	): Ledger.TransactionDto[] {
		const { accountId, categoryId, startDate, endDate, reviewStatus } = filter;
		const { changedAfterRevision } = filter;
		const where = and(
			accountId ? eq(transaction.accountId, accountId) : undefined,
			categoryId
				? or(
						eq(transaction.categoryId, categoryId),
						sql`exists (
							select 1 from ${transactionSplit}
							where ${transactionSplit.transactionId} = ${transaction.id}
								and ${transactionSplit.categoryId} = ${categoryId}
						)`,
					)
				: undefined,
			startDate ? gte(transaction.date, startDate) : undefined,
			endDate ? lte(transaction.date, endDate) : undefined,
			reviewStatus ? eq(transaction.reviewStatus, reviewStatus) : undefined,
			changedAfterRevision === undefined
				? undefined
				: gt(transaction.updatedRevision, changedAfterRevision),
		);
		const rows = entries(this.db, budgetId, where)
			.orderBy(
				desc(transaction.date),
				desc(transaction.createdAt),
				desc(transaction.id),
			)
			.all();
		// toDtos binds every id; chunk to stay under SQLite's variable limit.
		const dtos: Ledger.TransactionDto[] = [];
		for (let start = 0; start < rows.length; start += DTO_CHUNK_SIZE) {
			dtos.push(
				...toDtos(this.db, budgetId, rows.slice(start, start + DTO_CHUNK_SIZE)),
			);
		}
		return dtos;
	}

	/** The account of each transfer's other side, keyed by that side's id. */
	transferAccountIds(
		budgetId: string,
		rows: readonly Ledger.TransactionDto[],
	): Map<string, string> {
		const ids = [
			...new Set(rows.flatMap((row) => row.transferTransactionId ?? [])),
		];
		const accounts = new Map<string, string>();
		for (let start = 0; start < ids.length; start += DTO_CHUNK_SIZE) {
			const chunk = ids.slice(start, start + DTO_CHUNK_SIZE);
			for (const other of entries(
				this.db,
				budgetId,
				inArray(transaction.id, chunk),
			).all()) {
				accounts.set(other.id, other.accountId);
			}
		}
		return accounts;
	}

	create(
		budgetId: string,
		draft: Ledger.CreateTransactionInput,
		actorRole: BudgetRole = "editor",
	): Ledger.TransactionDto {
		requireWriteRole(actorRole);
		return this.db.transaction(
			(db) => createTransactionEntry(db, budgetId, draft),
			immediate,
		);
	}

	update(
		budgetId: string,
		transactionId: string,
		draft: Ledger.UpdateTransactionInput,
		actorRole: BudgetRole = "editor",
		{ reconciled: policy = "protect_facts" }: ReconciledOptions = {},
	): Ledger.TransactionDto {
		requireWriteRole(actorRole);
		if (
			draft !== null &&
			typeof draft === "object" &&
			"originalStatement" in draft &&
			(draft as { originalStatement?: unknown }).originalStatement !== undefined
		) {
			throw new ServiceError(
				422,
				"Original Statement cannot be changed after creation",
			);
		}
		const input = ledgerInput(updateInput, draft);
		return this.db.transaction((db) => {
			const {
				rows: [current],
				counterparts,
				splitTransferParentByCounterpart,
			} = loadAffectedEntries(db, budgetId, [transactionId]);
			if (policy === "refuse") refuseReconciledLinks(db, budgetId, current);
			saveEntry(
				db,
				budgetId,
				input,
				current,
				counterparts.get(transactionId),
				splitTransferParentByCounterpart.has(transactionId),
				policy === "override",
			);
			return toDtos(db, budgetId, [
				requireEntry(db, budgetId, transactionId),
			])[0];
		}, immediate);
	}

	delete(
		budgetId: string,
		transactionId: string,
		actorRole: BudgetRole = "editor",
		draft: Ledger.DeleteTransactionInput = {},
		options: ReconciledOptions = {},
	): void {
		requireWriteRole(actorRole);
		const { confirmedSplitRemovals } = ledgerInput(deleteInput, draft);
		deleteSelectedTransactions(
			this.db,
			budgetId,
			[transactionId],
			confirmedSplitRemovals,
			options,
		);
	}

	bulkAction(
		budgetId: string,
		draft: Ledger.BulkTransactionInput,
		actorRole: BudgetRole = "editor",
	) {
		requireWriteRole(actorRole);
		const input = ledgerInput(bulkInput, draft);
		const ids = [...new Set(input.transactionIds)];
		if (input.action === "delete") {
			return deleteSelectedTransactions(
				this.db,
				budgetId,
				ids,
				input.confirmedSplitRemovals,
			);
		}
		return this.db.transaction((db) => {
			const result = { ok: true as const, count: ids.length };
			if (input.action === "set_memo") {
				const rows = requireSelectedEntries(db, budgetId, ids);
				requireOpenAccounts(
					db,
					budgetId,
					rows.map((row) => row.accountId),
				);
				db.update(transaction)
					.set({ memo: input.memo })
					.where(inArray(transaction.id, ids))
					.run();
				return result;
			}
			const affectedEntries = loadAffectedEntries(db, budgetId, ids);
			if (input.action === "duplicate") {
				duplicateEntries(db, budgetId, affectedEntries);
				return result;
			}
			if (input.action === "move_to_account") {
				moveEntries(db, budgetId, affectedEntries, input);
				return result;
			}
			const { rows, affected } = affectedEntries;
			if (
				input.action === "set_category" &&
				affectedEntries.splitTransferIds.size > 0
			) {
				throw new ServiceError(
					409,
					"Cannot change the structure of a posted split transfer",
				);
			}
			const accounts = requireOpenAccounts(
				db,
				budgetId,
				affected.map((row) => row.accountId),
			);
			const affectedIds = affected.map((row) => row.id);
			const splits = splitsByEntry(db, affectedIds);
			if (input.action === "set_category") {
				setBulkCategory(
					db,
					budgetId,
					input.categoryId,
					affectedEntries,
					accounts,
					splits,
				);
			} else if (input.action === "set_reviewer") {
				requireReviewer(db, budgetId, input.reviewerId);
				if (
					input.reviewerId !== null &&
					rows.some(
						(row) =>
							row.entryKind !== "normal" || row.reviewStatus !== "needs_review",
					)
				) {
					throw new ServiceError(
						422,
						"Only transactions that need review can be assigned a reviewer",
					);
				}
				db.update(transaction)
					.set({ reviewerId: input.reviewerId })
					.where(inArray(transaction.id, ids))
					.run();
			} else if (input.action === "set_attribution") {
				requireAttributionMember(db, budgetId, input.attributedUserId);
				for (const row of rows) {
					propagateAttributionToInheritedSplits(
						db,
						row.id,
						row.attributedUserId,
						input.attributedUserId,
					);
				}
				db.update(transaction)
					.set({ attributedUserId: input.attributedUserId })
					.where(inArray(transaction.id, ids))
					.run();
			} else if (input.action === "set_goal_link") {
				setBulkGoalLink(db, budgetId, input, rows, splits);
			} else if (input.action === "add_tags") {
				const tagIds = requireTags(db, budgetId, input.tagIds);
				const pairs = ids.flatMap((transactionId) =>
					tagIds.map((tagId) => ({ transactionId, tagId })),
				);
				if (pairs.length > 0) {
					db.insert(transactionTag).values(pairs).onConflictDoNothing().run();
				}
			} else if (input.action === "remove_tags") {
				const tagIds = requireTags(db, budgetId, input.tagIds);
				db.delete(transactionTag)
					.where(
						and(
							inArray(transactionTag.transactionId, ids),
							inArray(transactionTag.tagId, tagIds),
						),
					)
					.run();
				const splitIds = ids.flatMap(
					(txId) => splits.get(txId)?.map((s) => s.id) ?? [],
				);
				if (splitIds.length > 0) {
					db.delete(transactionSplitTag)
						.where(
							and(
								inArray(transactionSplitTag.splitId, splitIds),
								inArray(transactionSplitTag.tagId, tagIds),
							),
						)
						.run();
				}
			} else {
				const unclearing = input.action === "set_cleared" && !input.cleared;
				if (unclearing && rows.some((row) => row.reconciled)) {
					throw new ReconciledTransactionError(
						"Cannot unclear reconciled transactions",
					);
				}
				let change: Partial<typeof transaction.$inferInsert>;
				if (input.action === "set_cleared") {
					change = { cleared: input.cleared };
				} else if (input.action === "set_review_status") {
					if (
						input.reviewStatus === "needs_review" &&
						rows.some((row) => row.entryKind !== "normal")
					) {
						throw new ServiceError(
							422,
							"Opening and adjustment transactions cannot be marked as needs review",
						);
					}
					if (input.reviewStatus === "reviewed") {
						change = { reviewStatus: "reviewed", reviewNote: null };
					} else {
						const normalizedNote = normalizeOptionalText(input.reviewNote);
						change =
							normalizedNote !== undefined
								? {
										reviewStatus: "needs_review",
										reviewNote: normalizedNote,
									}
								: { reviewStatus: "needs_review" };
					}
				} else if (input.action === "set_review_note") {
					const normalizedNote =
						normalizeOptionalText(input.reviewNote) ?? null;
					if (
						normalizedNote !== null &&
						rows.some((row) => row.entryKind !== "normal")
					) {
						throw new ServiceError(
							422,
							"Opening and adjustment transactions cannot have a review note",
						);
					}
					change = { reviewNote: normalizedNote };
				} else {
					if (rows.some((row) => row.entryKind !== "normal")) {
						throw new ServiceError(422, SPECIAL_ENTRY_HIDE_FORBIDDEN);
					}
					change = { isHidden: input.isHidden };
				}
				db.update(transaction)
					.set(change)
					.where(inArray(transaction.id, ids))
					.run();
				if (
					input.action === "set_review_status" &&
					input.reviewStatus === "needs_review"
				) {
					clearIneligibleReviewers(db, budgetId, ids);
				}
				if (
					input.action === "set_review_status" &&
					input.reviewStatus === "reviewed"
				) {
					const payees = new PayeeService(db);
					for (const payeeId of new Set(rows.map((row) => row.payeeId)))
						if (payeeId) payees.relearnCategory(budgetId, payeeId);
				}
			}
			return result;
		}, immediate);
	}

	reconcilePreview(...args: Parameters<AccountService["reconcilePreview"]>) {
		return new AccountService(this.db).reconcilePreview(...args);
	}

	reconcile(budgetId: string, input: Ledger.ReconcileInput) {
		return new AccountService(this.db).reconcile(budgetId, input);
	}
}

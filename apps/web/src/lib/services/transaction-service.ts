import {
	and,
	asc,
	desc,
	eq,
	getTableColumns,
	gte,
	inArray,
	lte,
	or,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import { z } from "zod";
import {
	budgetMember,
	category,
	financialAccount,
	payee,
	tag,
	transaction,
	transactionSplit,
	transactionSplitTag,
	transactionTag,
} from "@/db/schema";
import {
	type BudgetRole,
	isValidDay,
	isValidMinor,
	REVIEW_STATUSES,
	TAG_FILTER_MODES,
} from "@/lib/contracts/common";
import type * as Ledger from "@/lib/contracts/ledger";
import { generateId } from "@/lib/id";
import { AccountService, requireOpenAccounts } from "./account-service";
import {
	type DbExecutor,
	type LedgerDb,
	ledgerInput,
	PayeeService,
	requireBudget,
	requireCategories,
	ServiceError,
} from "./payee-service";
import { requireTags, toTagReference } from "./tag-service";

const id = z.string().min(1);
const day = z.string().refine(isValidDay, "Expected a valid YYYY-MM-DD date");
const minor = z.number().refine(isValidMinor, "Expected integer minor units");
const reviewStatus = z.enum(REVIEW_STATUSES);
const nullableId = id.nullable();
const memo = z.string().nullable().optional();
const reviewNote = z.string().nullable().optional();
const tagIdList = z.array(id);
const split = z.object({
	categoryId: nullableId,
	amount: minor,
	memo,
	tagIds: tagIdList.optional(),
});
const createInput = z.object({
	accountId: id,
	date: day,
	amount: minor,
	payeeId: nullableId.optional(),
	payeeName: z.string().optional(),
	categoryId: nullableId.optional(),
	memo,
	originalStatement: z.string().nullable().optional(),
	cleared: z.boolean().optional(),
	reviewStatus: reviewStatus.optional(),
	reviewerId: nullableId.optional(),
	reviewNote,
	isHidden: z.boolean().optional(),
	transferAccountId: nullableId.optional(),
	tagIds: tagIdList.optional(),
	splits: z.array(split).optional(),
});
const updateInput = createInput.omit({ originalStatement: true }).partial();
const filterInput = z
	.object({
		accountId: id,
		categoryId: id,
		payeeId: id,
		startDate: day,
		endDate: day,
		cleared: z.boolean(),
		reconciled: z.boolean(),
		reviewStatus,
		isHidden: z.boolean(),
		tagIds: tagIdList,
		tagFilterMode: z.enum(TAG_FILTER_MODES),
		search: z.string(),
		cursor: id,
		limit: z.number().int().positive(),
	})
	.partial();
const MAX_BULK_TRANSACTION_IDS = 400;
const selection = z.object({
	transactionIds: z.array(id).min(1).max(MAX_BULK_TRANSACTION_IDS),
});
const bulkInput = z.discriminatedUnion("action", [
	selection.extend({ action: z.literal("delete") }),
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
const immediate = { behavior: "immediate" } as const;

function requireTransactionWriteRole(actorRole: BudgetRole): void {
	if (actorRole === "viewer") {
		throw new ServiceError(403, "Forbidden");
	}
}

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

function requireEntry(db: DbExecutor, budgetId: string, entryId: string) {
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

function loadAffectedEntries(db: DbExecutor, budgetId: string, ids: string[]) {
	const rows = entries(db, budgetId, inArray(transaction.id, ids)).all();
	if (rows.length !== ids.length)
		throw new ServiceError(404, "Transaction not found");
	const byId = new Map(rows.map((row) => [row.id, row]));
	const missingIds = new Set<string>();
	for (const { transferTransactionId } of rows) {
		if (transferTransactionId && !byId.has(transferTransactionId))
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
		if (!row.transferTransactionId || counterparts.has(row.id)) continue;
		const other = requireReciprocalCounterpart(
			row,
			byId.get(row.transferTransactionId),
		);
		counterparts.set(row.id, other);
		counterparts.set(other.id, row);
	}
	return { rows, affected: [...byId.values()], counterparts };
}

const {
	createdAt: _createdAt,
	updatedAt: _updatedAt,
	...splitColumns
} = getTableColumns(transactionSplit);

function splitTagsBySplitId(
	db: DbExecutor,
	splitIds: string[],
): Map<string, Ledger.TagReference[]> {
	const map = new Map<string, Ledger.TagReference[]>();
	if (!splitIds.length) return map;
	const rows = db
		.select({
			splitId: transactionSplitTag.splitId,
			id: tag.id,
			name: tag.name,
			color: tag.color,
			isArchived: tag.isArchived,
		})
		.from(transactionSplitTag)
		.innerJoin(tag, eq(tag.id, transactionSplitTag.tagId))
		.where(inArray(transactionSplitTag.splitId, splitIds))
		.orderBy(asc(tag.sortOrder), asc(sql`lower(${tag.name})`), asc(tag.id))
		.all();
	for (const row of rows) {
		const ref = toTagReference(row);
		const existing = map.get(row.splitId);
		if (existing) existing.push(ref);
		else map.set(row.splitId, [ref]);
	}
	return map;
}

function transactionTagsByEntryId(
	db: DbExecutor,
	transactionIds: string[],
): Map<string, Ledger.TagReference[]> {
	const map = new Map<string, Ledger.TagReference[]>();
	if (!transactionIds.length) return map;
	const rows = db
		.select({
			transactionId: transactionTag.transactionId,
			id: tag.id,
			name: tag.name,
			color: tag.color,
			isArchived: tag.isArchived,
		})
		.from(transactionTag)
		.innerJoin(tag, eq(tag.id, transactionTag.tagId))
		.where(inArray(transactionTag.transactionId, transactionIds))
		.orderBy(asc(tag.sortOrder), asc(sql`lower(${tag.name})`), asc(tag.id))
		.all();
	for (const row of rows) {
		const ref = toTagReference(row);
		const existing = map.get(row.transactionId);
		if (existing) existing.push(ref);
		else map.set(row.transactionId, [ref]);
	}
	return map;
}

function splitRows(
	db: DbExecutor,
	ids: string[],
): Ledger.TransactionSplitDto[] {
	if (!ids.length) return [];
	const rows = db
		.select({ ...splitColumns, categoryName: category.name })
		.from(transactionSplit)
		.leftJoin(category, eq(category.id, transactionSplit.categoryId))
		.where(inArray(transactionSplit.transactionId, ids))
		.orderBy(transactionSplit.createdAt, transactionSplit.id)
		.all();
	const tagsBySplit = splitTagsBySplitId(
		db,
		rows.map((row) => row.id),
	);
	return rows.map((row) => ({
		...row,
		tags: tagsBySplit.get(row.id) ?? [],
	}));
}

function splitsByEntry(db: DbExecutor, ids: string[]) {
	const splitMap = new Map<string, Ledger.TransactionSplitDto[]>();
	for (const split of splitRows(db, ids)) {
		const found = splitMap.get(split.transactionId);
		if (found) found.push(split);
		else splitMap.set(split.transactionId, [split]);
	}
	return splitMap;
}

function toDtos(db: DbExecutor, rows: Entry[]): Ledger.TransactionDto[] {
	const ids = rows.map((row) => row.id);
	const splitMap = splitsByEntry(db, ids);
	const tagMap = transactionTagsByEntryId(db, ids);
	return rows.map(({ createdAt: _created, updatedAt: _updated, ...row }) => ({
		...row,
		tags: tagMap.get(row.id) ?? [],
		splits: splitMap.get(row.id) ?? [],
	}));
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

function normalizeReviewNote(
	value: string | null | undefined,
): string | null | undefined {
	if (value === undefined) return undefined;
	if (value === null) return null;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : null;
}

function requireReviewer(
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

const CROSS_BOUNDARY_CATEGORY_REQUIRED =
	"Cross-boundary transfers between Budget Accounts and Tracking Accounts require a category in Zero-Based Mode";
const SPECIAL_ENTRY_HIDE_FORBIDDEN =
	"Opening balance and reconciliation adjustment transactions cannot be hidden";

function requireCrossBoundaryCategory(
	db: DbExecutor,
	budgetId: string,
	categoryId: string | null,
) {
	if (categoryId !== null) return;
	if (requireBudget(db, budgetId).mode === "zero_based") {
		throw new ServiceError(422, CROSS_BOUNDARY_CATEGORY_REQUIRED);
	}
}

function transferCategoryAccountId(
	account: { id: string; onBudget: boolean },
	destination: { id: string; onBudget: boolean },
) {
	if (account.id === destination.id)
		throw new ServiceError(400, "Transfer accounts must be distinct");
	if (account.onBudget !== destination.onBudget)
		return account.onBudget ? account.id : destination.id;
}

function saveEntry(
	db: DbExecutor,
	budgetId: string,
	input: Partial<Ledger.CreateTransactionInput>,
	current?: Entry,
	other?: Entry,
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
	const changesClearingOrSplits =
		input.cleared === false || input.splits !== undefined;
	if (
		(current?.reconciled && changesClearingOrSplits) ||
		(structuralEdit && (current?.reconciled || other?.reconciled))
	) {
		throw new ServiceError(409, "Cannot change reconciled transaction facts");
	}
	if (
		current &&
		current.entryKind !== "normal" &&
		input.isHidden !== undefined
	) {
		throw new ServiceError(422, SPECIAL_ENTRY_HIDE_FORBIDDEN);
	}
	const splits = input.splits ?? (current ? splitRows(db, [current.id]) : []);
	let previousCategory = current?.categoryId;
	if (destination) previousCategory ??= other?.categoryId;
	else if (splits.length) previousCategory = null;
	const { categoryId = previousCategory ?? null } = input;
	const splitCategories = splits.map((split) => split.categoryId);
	requireCategories(db, budgetId, [categoryId, ...splitCategories]);
	const allRequestedTagIds = [
		...(input.tagIds ?? []),
		...(input.splits?.flatMap((s) => s.tagIds ?? []) ?? []),
	];
	requireTags(db, budgetId, allRequestedTagIds);
	validateSplits(splits, categoryId, Boolean(destination), amount);
	if (destination && categoryAccountId !== undefined) {
		requireCrossBoundaryCategory(db, budgetId, categoryId);
	}

	const normalizedReviewNote = normalizeReviewNote(input.reviewNote);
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

	const payees = new PayeeService(db);
	const payeeId = payees.resolveTransactionPayee(budgetId, input);
	const entryId = current?.id ?? generateId();
	const otherId = destination ? (other?.id ?? generateId()) : null;
	const {
		memo = current?.memo,
		originalStatement,
		cleared,
		isHidden = current?.isHidden,
	} = input;
	const nextReviewStatus =
		input.reviewStatus ?? current?.reviewStatus ?? "reviewed";
	const nextReviewerId =
		input.reviewerId !== undefined
			? input.reviewerId
			: (current?.reviewerId ?? null);
	const nextReviewNote =
		input.reviewStatus === "reviewed" ||
		(!current && nextReviewStatus === "reviewed")
			? null
			: normalizedReviewNote !== undefined
				? normalizedReviewNote
				: (current?.reviewNote ?? null);
	const posting = { id: entryId, accountId, date, amount };
	const metadata = {
		payeeId,
		memo,
		...(current ? {} : { originalStatement: originalStatement ?? null }),
		cleared,
		reviewStatus: nextReviewStatus,
		reviewerId: nextReviewerId,
		reviewNote: nextReviewNote,
		isHidden,
	};
	const link = {
		categoryId: categoryAccountId === accountId ? categoryId : null,
		transferTransactionId: otherId,
	};
	writeEntry(db, { ...posting, ...metadata, ...link }, current);
	if (destination && otherId) {
		const reciprocal = {
			id: otherId,
			accountId: destination.id,
			date,
			amount: -amount,
		};
		const paired = {
			...reciprocal,
			categoryId: categoryAccountId === destination.id ? categoryId : null,
			transferTransactionId: entryId,
		};
		writeEntry(
			db,
			other
				? paired
				: {
						...paired,
						reviewStatus: nextReviewStatus,
						reviewerId: nextReviewerId,
						reviewNote: nextReviewNote,
						isHidden,
						memo,
					},
			other,
		);
	} else if (other)
		db.delete(transaction).where(eq(transaction.id, other.id)).run();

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

	if (input.splits !== undefined) {
		if (current)
			db.delete(transactionSplit)
				.where(eq(transactionSplit.transactionId, entryId))
				.run();
		const replacements = input.splits.map((split) => ({
			id: generateId(),
			transactionId: entryId,
			categoryId: split.categoryId,
			amount: split.amount,
			memo: split.memo,
			tagIds: [...new Set(split.tagIds ?? [])],
		}));
		if (replacements.length) {
			db.insert(transactionSplit)
				.values(
					replacements.map(
						({ tagIds: _tagIds, ...splitValues }) => splitValues,
					),
				)
				.run();
			const splitTagRows = replacements.flatMap((replacement) =>
				replacement.tagIds.map((tagId) => ({
					splitId: replacement.id,
					tagId,
				})),
			);
			if (splitTagRows.length > 0) {
				db.insert(transactionSplitTag).values(splitTagRows).run();
			}
		}
	}
	const regularCreate = !current && !destination && !splits.length;
	if (regularCreate && categoryId && payeeId)
		payees.learnCategory(budgetId, payeeId, categoryId);
	return entryId;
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

export class TransactionService {
	constructor(private readonly db: LedgerDb) {}

	getById(budgetId: string, transactionId: string): Ledger.TransactionDto {
		return toDtos(this.db, [requireEntry(this.db, budgetId, transactionId)])[0];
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
		const categoryMatch =
			categoryId &&
			or(
				eq(transaction.categoryId, categoryId),
				splitMatch(eq(transactionSplit.categoryId, categoryId)),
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
		const { cleared, reviewStatus: statusFilter, reconciled, isHidden } = f;
		const baseWhere = and(
			accountId ? eq(transaction.accountId, accountId) : undefined,
			payeeId ? eq(transaction.payeeId, payeeId) : undefined,
			startDate ? gte(date, startDate) : undefined,
			endDate ? lte(date, endDate) : undefined,
			cleared === undefined ? undefined : eq(transaction.cleared, cleared),
			statusFilter === undefined
				? undefined
				: eq(transaction.reviewStatus, statusFilter),
			reconciled === undefined
				? undefined
				: eq(transaction.reconciled, reconciled),
			categoryMatch || undefined,
			tagMatch || undefined,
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
			transactions: toDtos(this.db, page),
			nextCursor,
			hiddenCount: hiddenRow?.count ?? 0,
		};
	}

	create(
		budgetId: string,
		draft: Ledger.CreateTransactionInput,
		actorRole: BudgetRole = "editor",
	): Ledger.TransactionDto {
		requireTransactionWriteRole(actorRole);
		const input = ledgerInput(createInput, draft);
		return this.db.transaction((db) => {
			const entryId = saveEntry(db, budgetId, input);
			return toDtos(db, [requireEntry(db, budgetId, entryId)])[0];
		}, immediate);
	}

	update(
		budgetId: string,
		transactionId: string,
		draft: Ledger.UpdateTransactionInput,
		actorRole: BudgetRole = "editor",
	): Ledger.TransactionDto {
		requireTransactionWriteRole(actorRole);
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
			} = loadAffectedEntries(db, budgetId, [transactionId]);
			saveEntry(db, budgetId, input, current, counterparts.get(transactionId));
			return toDtos(db, [requireEntry(db, budgetId, transactionId)])[0];
		}, immediate);
	}

	delete(
		budgetId: string,
		transactionId: string,
		actorRole: BudgetRole = "editor",
	): void {
		this.bulkAction(
			budgetId,
			{
				action: "delete",
				transactionIds: [transactionId],
			},
			actorRole,
		);
	}

	bulkAction(
		budgetId: string,
		draft: Ledger.BulkTransactionInput,
		actorRole: BudgetRole = "editor",
	) {
		requireTransactionWriteRole(actorRole);
		const input = ledgerInput(bulkInput, draft);
		const ids = [...new Set(input.transactionIds)];
		return this.db.transaction((db) => {
			const affectedEntries = loadAffectedEntries(db, budgetId, ids);
			const { rows, affected } = affectedEntries;
			const accounts = requireOpenAccounts(
				db,
				budgetId,
				affected.map((row) => row.accountId),
			);
			const affectedIds = affected.map((row) => row.id);
			const splits = splitsByEntry(db, affectedIds);
			if (input.action === "delete") {
				if (affected.some((row) => row.reconciled))
					throw new ServiceError(409, "Cannot delete a reconciled transaction");
				db.delete(transaction)
					.where(inArray(transaction.id, affectedIds))
					.run();
			} else if (input.action === "set_category") {
				setBulkCategory(
					db,
					budgetId,
					input.categoryId,
					affectedEntries,
					accounts,
					splits,
				);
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
					throw new ServiceError(409, "Cannot unclear reconciled transactions");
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
						const normalizedNote = normalizeReviewNote(input.reviewNote);
						change =
							normalizedNote !== undefined
								? {
										reviewStatus: "needs_review",
										reviewNote: normalizedNote,
									}
								: { reviewStatus: "needs_review" };
					}
				} else if (input.action === "set_review_note") {
					const normalizedNote = normalizeReviewNote(input.reviewNote) ?? null;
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
			}
			return { ok: true as const, count: ids.length };
		}, immediate);
	}

	reconcilePreview(...args: Parameters<AccountService["reconcilePreview"]>) {
		return new AccountService(this.db).reconcilePreview(...args);
	}

	reconcile(budgetId: string, input: Ledger.ReconcileInput) {
		return new AccountService(this.db).reconcile(budgetId, input);
	}
}

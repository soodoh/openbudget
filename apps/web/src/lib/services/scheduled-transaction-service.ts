import {
	and,
	asc,
	between,
	eq,
	exists,
	gt,
	inArray,
	lte,
	ne,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import {
	category,
	categoryGroup,
	financialAccount,
	payee,
	scheduledTransaction,
	scheduledTransactionOccurrence,
	scheduledTransactionSplit,
	scheduledTransactionSplitTag,
	scheduledTransactionTag,
	transaction,
	transactionTag,
} from "../../db/schema";
import type { BudgetRole, Day, ScheduleStatus } from "../contracts/common";
import {
	addDays,
	dayDistance,
	scheduledTransferCategoryRule,
} from "../contracts/common";
import type { TagReference } from "../contracts/ledger";
import type {
	CreateScheduledInput,
	ScheduledSplitDraft,
	ScheduledSplitDto,
	ScheduledTransactionDto,
	UpdateScheduledInput,
} from "../contracts/planning";
import {
	scheduleDateProblem,
	scheduleSplitProblem,
} from "../contracts/planning";
import {
	occurrenceLinkProblem,
	type RecurringLinkCandidateDto,
} from "../contracts/recurring";
import { generateId } from "../id";
import {
	advanceScheduledDate,
	canRewindNextDate,
	getTodayInTimezone,
	isStaleOverride,
	keepAnchorDay,
	usesAnchorDay,
} from "../planning/occurrences";
import {
	loadRecordedOccurrences,
	type OccurrenceState,
	resolveOccurrence,
} from "./occurrence-state";
import {
	type LedgerDb,
	PayeeService,
	requireBudget,
	requireCategories,
	requireWriteRole,
	ServiceError,
} from "./payee-service";
import { requireAccount } from "./require-account";
import {
	attributedReviewerId,
	decideNewRowReview,
	loadReviewPolicy,
	type ReviewDecision,
	type ReviewPolicy,
} from "./review-policy";
import { replaceSplitLines, type SplitLine } from "./split-lines";
import { loadTagsByOwnerId, requireTags } from "./tag-service";
import {
	requireCrossBoundaryCategory,
	transferCategoryAccountId,
} from "./transfer-validation";

type Db = LedgerDb;
type ScheduleValues = Required<
	Omit<CreateScheduledInput, "tagIds" | "splits">
> & {
	anchorDay: number;
};
type OccurrenceResult = { nextDate: Day | null; completed: boolean };
export type PostOccurrenceResult = OccurrenceResult & { transactionId: string };
export type SkipOccurrenceResult = OccurrenceResult;
export type LinkOccurrenceResult = OccurrenceResult;
export type UndoOccurrenceOverrideResult = OccurrenceResult;

const NO_RESOLVED_DATES: ReadonlySet<Day> = new Set();

export function dayOfMonth(day: Day): number {
	return Number(day.slice(8));
}

export class ScheduledTransactionService {
	constructor(private db: Db) {}

	/**
	 * Every Scheduled Transaction, or with `changedAfterRevision` only those
	 * whose **Budget Revision** moved past it. A split line or Tag edit counts
	 * as a change to its schedule (the revision triggers stamp the parent).
	 */
	list(
		budgetId: string,
		changedAfterRevision?: number,
	): ScheduledTransactionDto[] {
		const rows = selectSchedules(
			this.db,
			budgetId,
			changedAfterRevision === undefined
				? undefined
				: gt(scheduledTransaction.updatedRevision, changedAfterRevision),
		)
			// Schedules sharing a nextDate list in creation order; `id` is a random
			// UUID and `createdAt` can tie within a millisecond.
			.orderBy(
				asc(scheduledTransaction.nextDate),
				asc(sql`${scheduledTransaction}.rowid`),
			)
			.all();
		return toDtos(this.db, rows);
	}

	/** The Scheduled Transaction, if it belongs to the Budget; otherwise 404. */
	getById(budgetId: string, scheduleId: string): ScheduledTransactionDto {
		return toDtos(this.db, [requireSchedule(this.db, budgetId, scheduleId)])[0];
	}

	/**
	 * Whether `catchUp` may have something to post, without writing. Never false
	 * when it does; an overdue schedule on a closed account stays true.
	 */
	hasDue(budgetId: string, now = new Date()): boolean {
		const { timezone } = requireBudget(this.db, budgetId);
		const today = getTodayInTimezone(timezone, now);
		return selectDueSchedules(this.db, budgetId, today).get() !== undefined;
	}

	catchUp(budgetId: string, now = new Date()): void {
		this.db.transaction(
			(tx) => {
				const { timezone } = requireBudget(tx, budgetId);
				const today = getTodayInTimezone(timezone, now);
				const policy = loadReviewPolicy(tx, budgetId);
				const due = selectDueSchedules(tx, budgetId, today).all();
				for (const schedule of due) {
					let posting: ReturnType<typeof prepareOccurrence>;
					try {
						posting = prepareOccurrence(tx, budgetId, schedule);
					} catch (error) {
						// A closed account or invalidated template stays due until it is usable again.
						if (error instanceof ServiceError) continue;
						throw error;
					}
					let nextDate: Day | null = schedule.nextDate;
					while (nextDate !== null && nextDate <= today) {
						const occurrence: ScheduleRow = { ...schedule, nextDate };
						// Auto-post posts only an open occurrence: it never undoes a Skip
						// or a live Link, nor posts one a live ledger row already
						// resolves. The snapshot is loaded again each iteration, as the
						// last one wrote (Invariant 5).
						if (
							loadRecordedOccurrences(tx, [occurrence]).stateOf(
								occurrence.id,
								nextDate,
							).kind === "open"
						) {
							recordOccurrence(tx, occurrence, nextDate);
							writeOccurrence(
								tx,
								occurrence,
								nextDate,
								posting,
								scheduledReview(tx, budgetId, schedule, posting, policy),
							);
						}
						nextDate = advanceOccurrence(tx, occurrence).nextDate;
					}
				}
			},
			{ behavior: "immediate" },
		);
	}

	create(
		budgetId: string,
		input: CreateScheduledInput,
		actorRole: BudgetRole = "editor",
	): ScheduledTransactionDto {
		requireWriteRole(actorRole);
		return this.db.transaction(
			(tx) => this.createWithin(tx, budgetId, input, actorRole),
			{ behavior: "immediate" },
		);
	}

	/**
	 * `create` inside the caller's transaction, so a caller can check and
	 * create atomically. `anchorDay` pins the day of month a monthly or longer
	 * schedule keeps; it defaults to the day of `nextDate`, which a short
	 * month may have clamped (a charge on the 31st first due on Feb 28).
	 */
	createWithin(
		tx: Db,
		budgetId: string,
		input: CreateScheduledInput,
		actorRole: BudgetRole,
		anchorDay?: number,
	): ScheduledTransactionDto {
		requireWriteRole(actorRole);
		const tagIds = input.tagIds && [...new Set(input.tagIds)];
		const splits = input.splits?.map(normalizeSplit);
		const {
			accountId,
			transferAccountId = null,
			frequency,
			intervalDays = null,
			nextDate,
			endDate = null,
			autoPost = true,
			status = "active",
			amount,
			payeeId = null,
			categoryId = null,
			memo = null,
		} = input;
		const values: ScheduleValues = {
			accountId,
			transferAccountId,
			frequency,
			intervalDays,
			nextDate,
			endDate,
			anchorDay: anchorDay ?? dayOfMonth(nextDate),
			autoPost,
			status,
			amount,
			payeeId,
			categoryId,
			memo,
		};
		validateScheduleDates(values);
		validateSplits(tx, budgetId, values, splits ?? []);
		const writeValues = normalizeScheduleTransfer(tx, budgetId, values);
		if (tagIds) requireTags(tx, budgetId, tagIds);
		const id = generateId();
		tx.insert(scheduledTransaction)
			.values({ id, ...writeValues })
			.run();
		if (tagIds && tagIds.length > 0) {
			tx.insert(scheduledTransactionTag)
				.values(
					tagIds.map((tagId) => ({
						scheduledTransactionId: id,
						tagId,
					})),
				)
				.run();
		}
		if (splits) insertSplits(tx, id, splits);
		return toDtos(tx, [requireSchedule(tx, budgetId, id)])[0];
	}

	update(
		budgetId: string,
		scheduleId: string,
		input: UpdateScheduledInput,
		actorRole: BudgetRole = "editor",
	): ScheduledTransactionDto {
		requireWriteRole(actorRole);
		const tagIds = input.tagIds && [...new Set(input.tagIds)];
		const splits = input.splits?.map(normalizeSplit);
		return this.db.transaction(
			(tx) => {
				const current = toDtos(tx, [
					requireSchedule(tx, budgetId, scheduleId),
				])[0];
				if (input.nextDate !== undefined) {
					requireOccurrenceDate(current, input.expectedNextDate);
				}
				const {
					accountId = current.accountId,
					transferAccountId = current.transferAccountId,
					frequency = current.frequency,
					intervalDays = current.intervalDays,
					nextDate = current.nextDate,
					endDate = current.endDate,
					autoPost = current.autoPost,
					status = current.status,
					amount = current.amount,
					payeeId = current.payeeId,
					categoryId = current.categoryId,
					memo = current.memo,
				} = input;
				const anchorDay =
					nextDate === current.nextDate && usesAnchorDay(current.frequency)
						? keepAnchorDay(frequency, nextDate, current.anchorDay)
						: dayOfMonth(nextDate);
				const values: ScheduleValues = {
					accountId,
					transferAccountId,
					frequency,
					intervalDays,
					nextDate,
					endDate,
					anchorDay,
					autoPost,
					status,
					amount,
					payeeId,
					categoryId,
					memo,
				};
				validateScheduleDates(values);
				validateSplits(
					tx,
					budgetId,
					values,
					splits ??
						current.splits.map((split) => ({
							...split,
							tagIds: split.tags.map(({ id }) => id),
						})),
				);
				const writeValues = normalizeScheduleTransfer(tx, budgetId, values);
				if (tagIds !== undefined) requireTags(tx, budgetId, tagIds);
				tx.update(scheduledTransaction)
					.set(writeValues)
					.where(eq(scheduledTransaction.id, scheduleId))
					.run();
				if (tagIds !== undefined) {
					tx.delete(scheduledTransactionTag)
						.where(
							eq(scheduledTransactionTag.scheduledTransactionId, scheduleId),
						)
						.run();
					if (tagIds.length > 0) {
						tx.insert(scheduledTransactionTag)
							.values(
								tagIds.map((tagId) => ({
									scheduledTransactionId: scheduleId,
									tagId,
								})),
							)
							.run();
					}
				}
				if (splits) {
					tx.delete(scheduledTransactionSplit)
						.where(
							eq(scheduledTransactionSplit.scheduledTransactionId, scheduleId),
						)
						.run();
					insertSplits(tx, scheduleId, splits);
				}
				// An explicit `nextDate` is the caller's choice, so it stands.
				if (
					current.status !== "active" &&
					status === "active" &&
					input.nextDate === undefined
				) {
					// Throwing here rolls back every write above.
					moveToUnresolvedOccurrence(
						tx,
						requireSchedule(tx, budgetId, scheduleId),
					);
				}
				return toDtos(tx, [requireSchedule(tx, budgetId, scheduleId)])[0];
			},
			{ behavior: "immediate" },
		);
	}

	delete(
		budgetId: string,
		scheduleId: string,
		actorRole: BudgetRole = "editor",
	): void {
		requireWriteRole(actorRole);
		this.db.transaction(
			(tx) => {
				const schedule = requireSchedule(tx, budgetId, scheduleId);
				verifyReferences(tx, budgetId, schedule);
				tx.delete(scheduledTransaction)
					.where(eq(scheduledTransaction.id, scheduleId))
					.run();
			},
			{ behavior: "immediate" },
		);
	}

	/**
	 * Enters an unresolved occurrence, past or future, as a reviewed ledger
	 * transaction dated on it. Entering `nextDate` advances it, as the
	 * register's Enter Now does; entering any other occurrence leaves it.
	 */
	postOccurrence(
		budgetId: string,
		scheduleId: string,
		occurrenceDate: Day,
		actorRole: BudgetRole = "editor",
	): PostOccurrenceResult {
		requireWriteRole(actorRole);
		return this.db.transaction(
			(tx) => {
				const schedule = requireSchedule(tx, budgetId, scheduleId);
				requireActiveSchedule(schedule.status);
				requireEnterableOccurrence(tx, budgetId, schedule, occurrenceDate);
				const posting = prepareOccurrence(tx, budgetId, schedule);
				recordOccurrence(tx, schedule, occurrenceDate);
				const transactionId = writeOccurrence(
					tx,
					schedule,
					occurrenceDate,
					posting,
					{
						reviewStatus: "reviewed",
						reviewerId: null,
					},
				);
				// Posting is a reviewed save, so it counts toward the Payee's habit.
				if (!posting.destination && schedule.payeeId) {
					new PayeeService(tx).relearnCategory(budgetId, schedule.payeeId);
				}
				return {
					transactionId,
					...(occurrenceDate === schedule.nextDate
						? advanceOccurrence(tx, schedule)
						: { nextDate: schedule.nextDate, completed: false }),
				};
			},
			{ behavior: "immediate" },
		);
	}

	skipOccurrence(
		budgetId: string,
		scheduleId: string,
		occurrenceDate: Day,
		actorRole: BudgetRole = "editor",
	): SkipOccurrenceResult {
		requireWriteRole(actorRole);
		return this.db.transaction(
			(tx) => {
				const schedule = requireSchedule(tx, budgetId, scheduleId);
				requireActiveSchedule(schedule.status);
				requireOverridableOccurrence(tx, schedule, occurrenceDate);
				return overrideOccurrence(tx, schedule, occurrenceDate, {
					status: "skipped",
					linkedTransactionId: null,
				});
			},
			{ behavior: "immediate" },
		);
	}

	/**
	 * Undo skip / Unlink: deletes the occurrence's Skip or Link so it resolves
	 * automatically again. Undoing one before `nextDate` moves `nextDate` back
	 * to it, making it the schedule's next unresolved occurrence again, when it
	 * is still on the schedule's cadence and every cadence occurrence between
	 * it and `nextDate` is already resolved by a live posted ledger row, a
	 * Skip, or a live Link; a later advance steps over them. Otherwise
	 * `nextDate` stays unchanged so unresolved dates in between are not
	 * re-opened.
	 */
	undoOccurrenceOverride(
		budgetId: string,
		scheduleId: string,
		occurrenceDate: Day,
		actorRole: BudgetRole,
	): UndoOccurrenceOverrideResult {
		requireWriteRole(actorRole);
		return this.db.transaction(
			(tx) => {
				const schedule = requireSchedule(tx, budgetId, scheduleId);
				requireActiveSchedule(schedule.status);
				const removed = tx
					.delete(scheduledTransactionOccurrence)
					.where(
						and(
							eq(
								scheduledTransactionOccurrence.scheduledTransactionId,
								schedule.id,
							),
							eq(scheduledTransactionOccurrence.occurrenceDate, occurrenceDate),
							ne(scheduledTransactionOccurrence.status, "posted"),
						),
					)
					.returning({ date: scheduledTransactionOccurrence.occurrenceDate })
					.all();
				if (removed.length === 0) {
					throw new ServiceError(
						409,
						"That occurrence is not skipped or linked. Refresh and try again.",
					);
				}
				const resolved =
					occurrenceDate < schedule.nextDate
						? loadRecordedOccurrences(tx, [schedule], {
								after: occurrenceDate,
							}).resolvedDates(schedule.id)
						: NO_RESOLVED_DATES;
				if (!canRewindNextDate(schedule, occurrenceDate, resolved)) {
					return { nextDate: schedule.nextDate, completed: false };
				}
				tx.update(scheduledTransaction)
					.set({ nextDate: occurrenceDate })
					.where(eq(scheduledTransaction.id, schedule.id))
					.run();
				return { nextDate: occurrenceDate, completed: false };
			},
			{ behavior: "immediate" },
		);
	}

	/**
	 * Resolves an occurrence, past or future, to an existing ledger transaction
	 * for the schedule's Payee, ahead of automatic matching on the Recurring
	 * page. Linking the next occurrence advances `nextDate`, as posting does.
	 */
	linkOccurrence(
		budgetId: string,
		scheduleId: string,
		occurrenceDate: Day,
		transactionId: string,
		actorRole: BudgetRole,
	): LinkOccurrenceResult {
		requireWriteRole(actorRole);
		return this.db.transaction(
			(tx) => {
				const schedule = requireSchedule(tx, budgetId, scheduleId);
				requireActiveSchedule(schedule.status);
				// Before the transaction check: a date off the schedule is the
				// reason to report, whatever holds the transaction.
				requireOverridableOccurrence(tx, schedule, occurrenceDate);
				requireLinkableTransaction(
					tx,
					budgetId,
					{
						scheduleId: schedule.id,
						payeeId: schedule.payeeId,
						occurrenceDate,
					},
					transactionId,
				);
				return overrideOccurrence(tx, schedule, occurrenceDate, {
					status: "linked",
					linkedTransactionId: transactionId,
				});
			},
			{ behavior: "immediate" },
		);
	}

	/**
	 * The transactions the user may Link to one occurrence of a schedule,
	 * nearest the due date first.
	 */
	linkCandidates(
		budgetId: string,
		scheduleId: string,
		occurrenceDate: Day,
		actorRole: BudgetRole,
	): RecurringLinkCandidateDto[] {
		requireWriteRole(actorRole);
		const { payeeId } = requireSchedule(this.db, budgetId, scheduleId);
		if (payeeId === null) return [];
		return selectLinkable(
			this.db,
			budgetId,
			{ scheduleId, payeeId, occurrenceDate },
			between(
				transaction.date,
				addDays(occurrenceDate, -RECURRING_LINK_WINDOW_DAYS),
				addDays(occurrenceDate, RECURRING_LINK_WINDOW_DAYS),
			),
		).sort(
			(a, b) =>
				dayDistance(a.date, occurrenceDate) -
					dayDistance(b.date, occurrenceDate) ||
				a.date.localeCompare(b.date) ||
				a.transactionId.localeCompare(b.transactionId),
		);
	}
}

/** Link offers transactions dated at most this many days from the due date. */
export const RECURRING_LINK_WINDOW_DAYS = 31;

interface LinkTarget {
	scheduleId: string;
	payeeId: string;
	occurrenceDate: Day;
}

/**
 * Visible, ordinary rows for the schedule's Payee, each with the reason
 * `occurrenceLinkProblem` gives for refusing it as a Link target, or null.
 */
function classifyLinkable(
	db: Db,
	budgetId: string,
	target: LinkTarget,
	filter: SQL,
): { candidate: RecurringLinkCandidateDto; problem: string | null }[] {
	const rows = db
		.select({
			transactionId: transaction.id,
			accountId: transaction.accountId,
			accountName: financialAccount.name,
			date: transaction.date,
			amount: transaction.amount,
			memo: transaction.memo,
			cleared: transaction.cleared,
			reviewStatus: transaction.reviewStatus,
			scheduledTransactionId: transaction.scheduledTransactionId,
		})
		.from(transaction)
		.innerJoin(financialAccount, eq(financialAccount.id, transaction.accountId))
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				eq(transaction.isHidden, false),
				eq(transaction.entryKind, "normal"),
				eq(transaction.payeeId, target.payeeId),
				filter,
			),
		)
		.all();
	const held = new Set(
		otherLinks(
			db,
			target,
			rows.map(({ transactionId }) => transactionId),
		)
			.filter((link) => !link.stale)
			.map(({ transactionId }) => transactionId),
	);
	return rows.map(({ scheduledTransactionId, ...candidate }) => ({
		candidate,
		problem: occurrenceLinkProblem({
			postedFromSchedule: scheduledTransactionId !== null,
			heldByAnotherLink: held.has(candidate.transactionId),
		}),
	}));
}

/**
 * The ledger transactions a user may Link to an occurrence: those
 * `occurrenceLinkProblem` accepts.
 */
function selectLinkable(
	db: Db,
	budgetId: string,
	target: LinkTarget,
	filter: SQL,
): RecurringLinkCandidateDto[] {
	return classifyLinkable(db, budgetId, target, filter).flatMap(
		({ candidate, problem }) => (problem === null ? [candidate] : []),
	);
}

/**
 * The Links on occurrences other than the target that hold any of these
 * transactions. A stale Link (see `isStaleOverride`) holds nothing.
 */
function otherLinks(
	db: Db,
	{ scheduleId, occurrenceDate }: Omit<LinkTarget, "payeeId">,
	transactionIds: string[],
) {
	if (transactionIds.length === 0) return [];
	return db
		.select({
			scheduledTransactionId:
				scheduledTransactionOccurrence.scheduledTransactionId,
			occurrenceDate: scheduledTransactionOccurrence.occurrenceDate,
			linkedTransactionId: scheduledTransactionOccurrence.linkedTransactionId,
			frequency: scheduledTransaction.frequency,
			intervalDays: scheduledTransaction.intervalDays,
			nextDate: scheduledTransaction.nextDate,
			endDate: scheduledTransaction.endDate,
			anchorDay: scheduledTransaction.anchorDay,
			status: scheduledTransaction.status,
		})
		.from(scheduledTransactionOccurrence)
		.innerJoin(
			scheduledTransaction,
			eq(
				scheduledTransaction.id,
				scheduledTransactionOccurrence.scheduledTransactionId,
			),
		)
		.where(
			and(
				inArray(
					scheduledTransactionOccurrence.linkedTransactionId,
					transactionIds,
				),
				or(
					ne(scheduledTransactionOccurrence.scheduledTransactionId, scheduleId),
					ne(scheduledTransactionOccurrence.occurrenceDate, occurrenceDate),
				),
			),
		)
		.all()
		.map((link) => ({
			scheduleId: link.scheduledTransactionId,
			occurrenceDate: link.occurrenceDate,
			transactionId: link.linkedTransactionId as string,
			stale: isStaleOverride(link, link.occurrenceDate),
		}));
}

/** Throws unless the transaction may be linked to the schedule's occurrence. */
function requireLinkableTransaction(
	db: Db,
	budgetId: string,
	target: Omit<LinkTarget, "payeeId"> & { payeeId: string | null },
	transactionId: string,
): void {
	const { payeeId } = target;
	if (payeeId === null) {
		throw new ServiceError(
			400,
			"Only a Scheduled Transaction with a Payee can link a transaction",
		);
	}
	const [classified] = classifyLinkable(
		db,
		budgetId,
		{ ...target, payeeId },
		eq(transaction.id, transactionId),
	);
	if (classified) {
		if (classified.problem === null) return;
		throw new ServiceError(409, classified.problem);
	}
	const row = db
		.select({ id: transaction.id })
		.from(transaction)
		.innerJoin(financialAccount, eq(financialAccount.id, transaction.accountId))
		.where(
			and(
				eq(transaction.id, transactionId),
				eq(financialAccount.budgetId, budgetId),
			),
		)
		.get();
	if (!row) throw new ServiceError(404, "Transaction not found");
	throw new ServiceError(
		409,
		"Link a visible, ordinary transaction for this Payee",
	);
}

const transferAccount = alias(financialAccount, "transfer_account");

function selectSchedules(db: Db, budgetId: string, filter?: SQL) {
	return db
		.select({
			id: scheduledTransaction.id,
			accountId: scheduledTransaction.accountId,
			accountName: financialAccount.name,
			transferAccountId: scheduledTransaction.transferAccountId,
			transferAccountName: transferAccount.name,
			closed: financialAccount.closed,
			frequency: scheduledTransaction.frequency,
			intervalDays: scheduledTransaction.intervalDays,
			nextDate: scheduledTransaction.nextDate,
			endDate: scheduledTransaction.endDate,
			anchorDay: scheduledTransaction.anchorDay,
			autoPost: scheduledTransaction.autoPost,
			status: scheduledTransaction.status,
			amount: scheduledTransaction.amount,
			payeeId: scheduledTransaction.payeeId,
			payeeName: payee.name,
			categoryId: scheduledTransaction.categoryId,
			categoryName: category.name,
			memo: scheduledTransaction.memo,
		})
		.from(scheduledTransaction)
		.innerJoin(
			financialAccount,
			eq(scheduledTransaction.accountId, financialAccount.id),
		)
		.leftJoin(
			transferAccount,
			and(
				eq(scheduledTransaction.transferAccountId, transferAccount.id),
				eq(transferAccount.budgetId, budgetId),
			),
		)
		.leftJoin(
			payee,
			and(
				eq(scheduledTransaction.payeeId, payee.id),
				eq(payee.budgetId, budgetId),
			),
		)
		.leftJoin(
			category,
			and(
				eq(scheduledTransaction.categoryId, category.id),
				exists(
					db
						.select({ id: categoryGroup.id })
						.from(categoryGroup)
						.where(
							and(
								eq(category.groupId, categoryGroup.id),
								eq(categoryGroup.budgetId, budgetId),
							),
						),
				),
			),
		)
		.where(and(eq(financialAccount.budgetId, budgetId), filter));
}

type ScheduleRow = ReturnType<
	ReturnType<typeof selectSchedules>["all"]
>[number];

/** Active auto-post schedules whose next occurrence is on or before `today`. */
function selectDueSchedules(db: Db, budgetId: string, today: Day) {
	return selectSchedules(
		db,
		budgetId,
		and(
			eq(scheduledTransaction.status, "active"),
			eq(scheduledTransaction.autoPost, true),
			lte(scheduledTransaction.nextDate, today),
		),
	);
}

function toDto(
	{ closed: _closed, ...row }: ScheduleRow,
	tags: TagReference[],
	splits: ScheduledSplitDto[],
): ScheduledTransactionDto {
	return {
		...row,
		anchorDay: row.anchorDay ?? dayOfMonth(row.nextDate),
		tags,
		splits,
	};
}

function toDtos(db: Db, rows: ScheduleRow[]): ScheduledTransactionDto[] {
	const ids = rows.map(({ id }) => id);
	const tagsMap = loadTagsByOwnerId(db, "scheduledTransaction", ids);
	const splitMap = loadSplits(db, ids);
	return rows.map((row) =>
		toDto(row, tagsMap.get(row.id) ?? [], splitMap.get(row.id) ?? []),
	);
}

function loadSplits(db: Db, ids: string[]): Map<string, ScheduledSplitDto[]> {
	const splits = new Map<string, ScheduledSplitDto[]>();
	if (ids.length === 0) return splits;
	const rows = db
		.select()
		.from(scheduledTransactionSplit)
		.where(inArray(scheduledTransactionSplit.scheduledTransactionId, ids))
		.orderBy(sql`${scheduledTransactionSplit}.rowid`)
		.all();
	const tags = loadTagsByOwnerId(
		db,
		"scheduledTransactionSplit",
		rows.map(({ id }) => id),
	);
	for (const {
		scheduledTransactionId,
		createdAt: _createdAt,
		updatedAt: _updatedAt,
		...row
	} of rows) {
		const split = { ...row, tags: tags.get(row.id) ?? [] };
		const parent = splits.get(scheduledTransactionId);
		if (parent) parent.push(split);
		else splits.set(scheduledTransactionId, [split]);
	}
	return splits;
}

type SplitValues = Required<ScheduledSplitDraft>;

function normalizeSplit({
	amount,
	categoryId = null,
	payeeId = null,
	transferAccountId = null,
	memo = null,
	tagIds = [],
}: ScheduledSplitDraft): SplitValues {
	return { amount, categoryId, payeeId, transferAccountId, memo, tagIds };
}

function validateSplits(
	db: Db,
	budgetId: string,
	schedule: ScheduleValues,
	splits: SplitValues[],
) {
	const problem = scheduleSplitProblem(
		{
			amount: schedule.amount,
			hasCategory: schedule.categoryId !== null,
			hasTransfer: schedule.transferAccountId !== null,
		},
		splits.map(({ amount }) => amount),
	);
	if (problem) throw new ServiceError(400, problem);
	for (const split of splits) {
		const { destination, categoryAccountId } = verifyReferences(db, budgetId, {
			...split,
			accountId: schedule.accountId,
		});
		if (destination && categoryAccountId !== undefined)
			requireCrossBoundaryCategory(db, budgetId, split.categoryId);
		requireTags(db, budgetId, split.tagIds);
	}
}

function insertSplits(
	db: Db,
	scheduledTransactionId: string,
	splits: SplitValues[],
) {
	for (const { tagIds, ...split } of splits) {
		const id = generateId();
		db.insert(scheduledTransactionSplit)
			.values({ id, scheduledTransactionId, ...split })
			.run();
		const distinctTagIds = [...new Set(tagIds)];
		if (distinctTagIds.length > 0) {
			db.insert(scheduledTransactionSplitTag)
				.values(distinctTagIds.map((tagId) => ({ splitId: id, tagId })))
				.run();
		}
	}
}

function requireSchedule(
	db: Db,
	budgetId: string,
	scheduleId: string,
): ScheduleRow {
	const schedule = selectSchedules(
		db,
		budgetId,
		eq(scheduledTransaction.id, scheduleId),
	).get();
	if (!schedule) throw new ServiceError(404, "Schedule not found");
	return schedule;
}

function requireActiveSchedule(status: ScheduleStatus): void {
	if (status === "paused") {
		throw new ServiceError(
			409,
			"Scheduled transaction is paused; resume it first",
		);
	}
	if (status === "ended") {
		throw new ServiceError(409, "Scheduled transaction has ended");
	}
}

function requireOccurrenceDate(
	schedule: { nextDate: Day },
	expected: Day | undefined,
): void {
	if (schedule.nextDate !== expected) {
		throw new ServiceError(
			409,
			"The next occurrence has changed. Refresh and try again.",
		);
	}
}

/**
 * The 409 message for refusing `action` on an occurrence in `state`, or null
 * when it may go ahead. The one place that maps occurrence state to what Enter
 * Now ("enter") and Skip or Link ("override") may do:
 * - off the schedule: neither (a cadence edit can strand a record due on or
 *   after `nextDate`, so such a date must be an upcoming occurrence);
 * - posted: neither, while its live ledger row still resolves it;
 * - linked: Enter Now is refused; Skip and Link replace the Link;
 * - skipped: Enter Now is refused unless it is `nextDate`, which is what the
 *   register offers, so an edit that makes a skipped occurrence next still lets
 *   it be entered by hand; Skip and Link replace the Skip;
 * - auto (paid by a Transaction Match or Payee row): Enter Now is refused;
 * - open: both, including an orphaned post or a Link to a hidden or deleted
 *   row.
 */
function occurrenceActionProblem(
	action: "enter" | "override",
	state: OccurrenceState,
	isNextDate: boolean,
): string | null {
	switch (state.kind) {
		case "off_schedule":
			return "That date is not an occurrence of this schedule. Refresh and try again.";
		case "posted":
			return "Scheduled occurrence has already been posted";
		case "linked":
			return action === "enter"
				? "Scheduled occurrence is already linked to a transaction"
				: null;
		case "skipped":
			return action === "enter" && !isNextDate
				? "Scheduled occurrence has been skipped"
				: null;
		case "auto":
			return action === "enter"
				? "Scheduled occurrence is already paid by a transaction. Refresh and try again."
				: null;
		case "open":
			return null;
	}
}

/** Throws the 409 `occurrenceActionProblem` gives for `action` in `state`. */
function requireOccurrenceAction(
	schedule: ScheduleRow,
	occurrenceDate: Day,
	action: "enter" | "override",
	state: OccurrenceState,
): void {
	const problem = occurrenceActionProblem(
		action,
		state,
		occurrenceDate === schedule.nextDate,
	);
	if (problem) throw new ServiceError(409, problem);
}

/**
 * Throws unless Enter Now may post `occurrenceDate`: not refused by its
 * recorded state, and not already paid by a transaction through automatic
 * resolution. A posted occurrence whose ledger row is gone is Missed again, so
 * it is entered afresh unless automatic resolution already pays it.
 */
function requireEnterableOccurrence(
	db: Db,
	budgetId: string,
	schedule: ScheduleRow,
	occurrenceDate: Day,
): void {
	requireOccurrenceAction(
		schedule,
		occurrenceDate,
		"enter",
		resolveOccurrence(db, budgetId, schedule, occurrenceDate),
	);
}

/** Throws unless Skip or Link may override the occurrence. */
function requireOverridableOccurrence(
	db: Db,
	schedule: ScheduleRow,
	occurrenceDate: Day,
): void {
	requireOccurrenceAction(
		schedule,
		occurrenceDate,
		"override",
		loadRecordedOccurrences(db, [schedule]).stateOf(
			schedule.id,
			occurrenceDate,
		),
	);
}

/** A Skip, or a Link to an existing ledger transaction. */
type OccurrenceOverride =
	| { status: "skipped"; linkedTransactionId: null }
	| { status: "linked"; linkedTransactionId: string };

/**
 * Records a Skip or Link for an occurrence `requireOverridableOccurrence`
 * accepted: one recorded before `nextDate`, or an upcoming one. An occurrence
 * its posted ledger row still resolves can't be overridden. Overriding the
 * next occurrence advances `nextDate`.
 */
function overrideOccurrence(
	db: Db,
	schedule: ScheduleRow,
	occurrenceDate: Day,
	override: OccurrenceOverride,
): OccurrenceResult {
	if (override.status === "linked") {
		// Any other Link still on this transaction is stale: drop it, so a later
		// cadence edit can't revive a second claim on the transaction.
		for (const link of otherLinks(
			db,
			{ scheduleId: schedule.id, occurrenceDate },
			[override.linkedTransactionId],
		)) {
			db.delete(scheduledTransactionOccurrence)
				.where(
					and(
						eq(
							scheduledTransactionOccurrence.scheduledTransactionId,
							link.scheduleId,
						),
						eq(
							scheduledTransactionOccurrence.occurrenceDate,
							link.occurrenceDate,
						),
					),
				)
				.run();
		}
	}
	db.insert(scheduledTransactionOccurrence)
		.values({
			scheduledTransactionId: schedule.id,
			occurrenceDate,
			...override,
		})
		.onConflictDoUpdate({
			target: [
				scheduledTransactionOccurrence.scheduledTransactionId,
				scheduledTransactionOccurrence.occurrenceDate,
			],
			set: override,
		})
		.run();
	return occurrenceDate === schedule.nextDate
		? advanceOccurrence(db, schedule)
		: { nextDate: schedule.nextDate, completed: false };
}

function validateScheduleDates(values: ScheduleValues): void {
	const problem = scheduleDateProblem(values);
	if (problem) throw new ServiceError(400, problem);
}

type ScheduleReferences = Pick<
	ScheduleValues,
	"accountId" | "transferAccountId" | "payeeId" | "categoryId"
>;
function normalizeScheduleTransfer(
	db: Db,
	budgetId: string,
	values: ScheduleValues,
): ScheduleValues {
	const { account, destination } = verifyReferences(db, budgetId, values);
	if (!destination) return values;
	const rule = scheduledTransferCategoryRule(
		account,
		destination,
		requireBudget(db, budgetId).mode,
	);
	if (rule === "required") {
		requireCrossBoundaryCategory(db, budgetId, values.categoryId);
	}
	return {
		...values,
		payeeId: null,
		categoryId: rule === "drop" ? null : values.categoryId,
	};
}

function verifyReferences(
	db: Db,
	budgetId: string,
	{ accountId, transferAccountId, payeeId, categoryId }: ScheduleReferences,
) {
	const account = requireAccount(db, budgetId, accountId);
	const destination =
		transferAccountId === null
			? null
			: requireAccount(db, budgetId, transferAccountId);
	const categoryAccountId = destination
		? transferCategoryAccountId(account, destination)
		: accountId;
	if (
		payeeId !== null &&
		!db
			.select({ id: payee.id })
			.from(payee)
			.where(and(eq(payee.id, payeeId), eq(payee.budgetId, budgetId)))
			.get()
	) {
		throw new ServiceError(404, "Payee not found");
	}
	requireCategories(db, budgetId, [categoryId]);
	return { account, destination, categoryAccountId };
}

function prepareOccurrence(tx: Db, budgetId: string, schedule: ScheduleRow) {
	if (schedule.closed) throw new ServiceError(409, "Account is closed");
	const { account, destination, categoryAccountId } = verifyReferences(
		tx,
		budgetId,
		schedule,
	);
	if (destination?.closed)
		throw new ServiceError(409, "Destination account is closed");
	if (destination && categoryAccountId !== undefined) {
		requireCrossBoundaryCategory(tx, budgetId, schedule.categoryId);
	}
	const splits = [];
	for (const template of loadSplits(tx, [schedule.id]).get(schedule.id) ?? []) {
		const splitDestination =
			template.transferAccountId === null
				? null
				: requireAccount(tx, budgetId, template.transferAccountId);
		if (splitDestination?.closed)
			throw new ServiceError(409, "Destination account is closed");
		const splitCategoryAccountId = splitDestination
			? transferCategoryAccountId(account, splitDestination)
			: undefined;
		if (splitCategoryAccountId !== undefined) {
			requireCrossBoundaryCategory(tx, budgetId, template.categoryId);
		}
		splits.push({
			template,
			destination: splitDestination,
			categoryAccountId: splitCategoryAccountId,
		});
	}
	const attachedTags = tx
		.select({ tagId: scheduledTransactionTag.tagId })
		.from(scheduledTransactionTag)
		.where(eq(scheduledTransactionTag.scheduledTransactionId, schedule.id))
		.all();
	return { account, destination, categoryAccountId, splits, attachedTags };
}

/**
 * Records `occurrenceDate` as posted, storing the original occurrence date
 * independently of editable ledger entries. It takes over whatever record the
 * date has, so callers check the occurrence is open (or enterable) in the same
 * immediate transaction just before it.
 */
function recordOccurrence(
	db: Db,
	schedule: Pick<ScheduleRow, "id">,
	occurrenceDate: Day,
): void {
	db.insert(scheduledTransactionOccurrence)
		.values({
			scheduledTransactionId: schedule.id,
			occurrenceDate,
			status: "posted",
			linkedTransactionId: null,
		})
		.onConflictDoUpdate({
			target: [
				scheduledTransactionOccurrence.scheduledTransactionId,
				scheduledTransactionOccurrence.occurrenceDate,
			],
			set: { status: "posted", linkedTransactionId: null },
		})
		.run();
}

function writeOccurrence(
	tx: Db,
	schedule: ScheduleRow,
	occurrenceDate: Day,
	posting: ReturnType<typeof prepareOccurrence>,
	review: ReviewDecision,
): string {
	const { account, destination, categoryAccountId, splits, attachedTags } =
		posting;
	const transactionId = generateId();
	const counterpartId = destination ? generateId() : null;
	const occurrence = {
		date: occurrenceDate,
		memo: schedule.memo,
		reconciled: false,
		reviewStatus: review.reviewStatus,
		reviewerId: review.reviewerId,
		entryKind: "normal",
	} as const;
	const entries: (typeof transaction.$inferInsert)[] = [
		{
			...occurrence,
			id: transactionId,
			// Only this primary row: a transfer counterpart never resolves the
			// occurrence on its own.
			scheduledTransactionId: schedule.id,
			accountId: account.id,
			amount: schedule.amount,
			payeeId: destination ? null : schedule.payeeId,
			categoryId: categoryAccountId === account.id ? schedule.categoryId : null,
			cleared: account.type === "cash",
			transferTransactionId: counterpartId,
			attributedUserId: account.attributedUserId,
		},
	];
	if (destination && counterpartId) {
		entries.push({
			...occurrence,
			id: counterpartId,
			accountId: destination.id,
			amount: -schedule.amount,
			payeeId: null,
			categoryId:
				categoryAccountId === destination.id ? schedule.categoryId : null,
			cleared: destination.type === "cash",
			transferTransactionId: transactionId,
			attributedUserId: destination.attributedUserId,
		});
	}
	const postedSplits = splits.map(
		({ template: split, destination, categoryAccountId }): SplitLine => {
			let transferTransactionId: string | null = null;
			if (destination) {
				transferTransactionId = generateId();
				entries.push({
					...occurrence,
					id: transferTransactionId,
					accountId: destination.id,
					amount: -split.amount,
					payeeId: null,
					categoryId:
						categoryAccountId === destination.id ? split.categoryId : null,
					memo: split.memo,
					cleared: destination.type === "cash",
					transferTransactionId: transactionId,
					attributedUserId: destination.attributedUserId,
				});
			}
			return {
				categoryId: split.categoryId,
				payeeId: split.payeeId,
				transferTransactionId,
				amount: split.amount,
				memo: split.memo,
				goalLink: null,
				tagIds: split.tags.map((tag) => tag.id),
			};
		},
	);
	// Scheduled occurrences write directly to the ledger: no automatic Transaction
	// Rules or payee autofill on either leg. Callers decide whether to relearn.
	tx.insert(transaction).values(entries).run();
	if (postedSplits.length) {
		replaceSplitLines(tx, transactionId, postedSplits);
	}
	if (attachedTags.length > 0) {
		const taggedEntryIds = counterpartId
			? [transactionId, counterpartId]
			: [transactionId];
		tx.insert(transactionTag)
			.values(
				taggedEntryIds.flatMap((id) =>
					attachedTags.map(({ tagId }) => ({ transactionId: id, tagId })),
				),
			)
			.run();
	}
	return transactionId;
}

/**
 * How an auto-posted occurrence starts out: the Budget's auto-flag
 * preferences decide Needs Review, and the Reviewer follows Member Attribution
 * when the Budget opts in.
 */
function scheduledReview(
	tx: Db,
	budgetId: string,
	schedule: ScheduleRow,
	posting: ReturnType<typeof prepareOccurrence>,
	policy: ReviewPolicy,
): ReviewDecision {
	const { account, destination, splits } = posting;
	return decideNewRowReview(policy, {
		origin: "scheduled",
		uncategorized:
			account.onBudget &&
			schedule.categoryId === null &&
			!destination &&
			splits.length === 0,
		attributedReviewerId: attributedReviewerId(
			tx,
			budgetId,
			account.attributedUserId,
		),
	});
}

/**
 * The first occurrence after `nextDate` that is not in `resolved`, or null when
 * the schedule has none left on or before `endDate`.
 */
function followingUnresolvedDate(
	schedule: ScheduleRow,
	resolved: ReadonlySet<Day>,
): Day | null {
	const anchorDay = schedule.anchorDay ?? dayOfMonth(schedule.nextDate);
	let nextDate: Day | null = schedule.nextDate;
	do {
		nextDate = advanceScheduledDate(
			nextDate,
			schedule.frequency,
			schedule.intervalDays,
			anchorDay,
		);
	} while (
		nextDate !== null &&
		resolved.has(nextDate) &&
		(schedule.endDate === null || nextDate <= schedule.endDate)
	);
	return nextDate !== null &&
		schedule.endDate !== null &&
		nextDate > schedule.endDate
		? null
		: nextDate;
}

function advanceOccurrence(db: Db, schedule: ScheduleRow): OccurrenceResult {
	// Occurrences with a live posted ledger row, Skip, or live Link are
	// resolved: the next one is the first after them. A posted one lies ahead
	// when entered early, or once an undo (or an edit) moved `nextDate` back
	// before it; if its ledger row was deleted, `resolvedDates` omits it so it
	// is due again.
	const nextDate = followingUnresolvedDate(
		schedule,
		loadRecordedOccurrences(db, [schedule], {
			after: schedule.nextDate,
		}).resolvedDates(schedule.id),
	);
	if (nextDate === null) {
		db.update(scheduledTransaction)
			.set({ status: "ended" })
			.where(eq(scheduledTransaction.id, schedule.id))
			.run();
		return { nextDate: null, completed: true };
	}
	db.update(scheduledTransaction)
		.set({ nextDate })
		.where(eq(scheduledTransaction.id, schedule.id))
		.run();
	return { nextDate, completed: false };
}

/**
 * Keeps a schedule becoming active on an unresolved occurrence: a resolved
 * `nextDate` (as a schedule that ran out of occurrences has) moves to the next
 * unresolved one, and 409s when none is left.
 */
function moveToUnresolvedOccurrence(db: Db, schedule: ScheduleRow): void {
	const resolved = loadRecordedOccurrences(db, [schedule]).resolvedDates(
		schedule.id,
	);
	if (!resolved.has(schedule.nextDate)) return;
	const nextDate = followingUnresolvedDate(schedule, resolved);
	if (nextDate === null) {
		throw new ServiceError(
			409,
			"This schedule has no occurrences left. Change its end date or next date to resume it.",
		);
	}
	db.update(scheduledTransaction)
		.set({ nextDate })
		.where(eq(scheduledTransaction.id, schedule.id))
		.run();
}

/**
 * Occurrence State: the one place that answers *what state is occurrence
 * (schedule, date) in?* It holds both tiers of the resolution engine:
 * - the recorded tier (`loadRecordedOccurrences`): what the schedule's
 *   recorded occurrences (posted, Skip, Link) and their ledger rows say;
 * - the automatic tier (`resolveMonth`, `resolveOccurrence`): Transaction
 *   Match and Payee rows paired with open occurrences by global matching.
 * Write policy (which state allows which action) stays with the callers.
 */
import {
	and,
	asc,
	between,
	eq,
	exists,
	gt,
	inArray,
	isNotNull,
	isNull,
	ne,
	or,
	sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import {
	category,
	financialAccount,
	payee,
	scheduledTransaction,
	scheduledTransactionOccurrence,
	scheduledTransactionSplit,
	transaction,
} from "@/db/schema";
import {
	addDays,
	addMonths,
	crossBoundaryTransferRequiresCategory,
	type Day,
	dayDistance,
	lastDayOfMonth,
	type Month,
	monthFromDay,
	type RecurringOccurrenceOverride,
	type RecurringResolutionSource,
	type ScheduledOccurrenceStatus,
	type ScheduleFrequency,
	type ScheduleStatus,
} from "../contracts/common";
import {
	expandOccurrencesInMonth,
	isStaleOverride,
	isUpcomingOccurrence,
} from "../planning/occurrences";
import { type DbExecutor, requireBudget } from "./payee-service";

const linkedTransaction = alias(transaction, "linked_transaction");

/** Schedule fields occurrence state depends on (cadence, stale rule, matching). */
export type OccurrenceSchedule = {
	id: string;
	accountId: string;
	status: ScheduleStatus;
	frequency: ScheduleFrequency;
	intervalDays: number | null;
	nextDate: Day;
	endDate: Day | null;
	anchorDay: number | null;
	amount: number;
	payeeId: string | null;
};

/** The ledger columns an occurrence's resolving row is read with. */
const ledgerColumns = {
	id: transaction.id,
	accountId: transaction.accountId,
	date: transaction.date,
	amount: transaction.amount,
	payeeId: transaction.payeeId,
	cleared: transaction.cleared,
	reviewStatus: transaction.reviewStatus,
	scheduledTransactionId: transaction.scheduledTransactionId,
	matchState: transaction.matchState,
	entryKind: transaction.entryKind,
};

/** A ledger row that resolves an occurrence. */
export type OccurrenceLedgerRow = Pick<
	typeof transaction.$inferSelect,
	keyof typeof ledgerColumns
>;

export type RecordedOccurrenceState =
	/** Not on the schedule's cadence, or a stale record (`isStaleOverride`). */
	| { kind: "off_schedule" }
	/** Unresolved, including an orphaned post and a Link to a hidden or deleted row. */
	| { kind: "open" }
	/** Posted: the live, visible row the schedule posted for it, even if re-dated. */
	| { kind: "posted"; row: OccurrenceLedgerRow }
	| { kind: "skipped" }
	/** Linked to a live, visible row (`liveLink`). */
	| { kind: "linked"; row: OccurrenceLedgerRow };

export type OccurrenceState =
	| RecordedOccurrenceState
	| {
			kind: "auto";
			via: Extract<RecurringResolutionSource, "transaction_match" | "payee">;
			row: OccurrenceLedgerRow;
	  };

/** A recorded state that a ledger row resolves: `posted` or `linked`. */
export type RecordedResolution = Extract<
	RecordedOccurrenceState,
	{ row: unknown }
>;

/**
 * The recorded tier of a batch of schedules' occurrences.
 *
 * Invariants:
 * 1. Precedence: a stale record (`isStaleOverride`) is `off_schedule`, except
 *    that a stale `posted` record whose ledger row is still live stays
 *    `posted` (history). A date with no record that is not an upcoming
 *    occurrence is also `off_schedule`; a record counts as an occurrence on
 *    its own only before `nextDate`. Then `posted` (live row), `linked`
 *    (live Link), `skipped`, and otherwise `open`.
 * 2. Hidden or deleted ledger rows never resolve anything: an orphaned
 *    `posted` record and a Link to a hidden or deleted row are `open`.
 * 3. Posted rows pair against all of the schedule's visible rows, whatever
 *    their date, so an earlier re-dated row never pays a later occurrence.
 * 4. Loaded with `after`, it answers only for dates after it: `stateOf`
 *    throws `RangeError` for an earlier date, and `resolvedDates` and
 *    `resolutions` leave earlier dates out.
 * 5. It is a snapshot of the transaction it was loaded in. Load it again
 *    after writing a schedule's occurrences, its ledger rows, or `nextDate`.
 *
 * Every method throws for a schedule it was not loaded with.
 */
export interface RecordedOccurrences {
	stateOf(scheduleId: string, date: Day): RecordedOccurrenceState;
	/** Dates in state `posted`, `skipped` or `linked`. */
	resolvedDates(scheduleId: string): ReadonlySet<Day>;
	/** `posted` and `linked` states, newest first, in any month (schedule history). */
	resolutions(scheduleId: string): { date: Day; state: RecordedResolution }[];
}

/** Identifies one occurrence of a schedule. */
function occurrenceKey(scheduleId: string, dueDate: string): string {
	return `${scheduleId}|${dueDate}`;
}

interface PostedLedgerRowCandidate {
	id: string;
	accountId: string;
	date: string;
	scheduledTransactionId: string | null;
}

interface RecordedPostedOccurrence {
	scheduleId: string;
	accountId: string;
	date: Day;
}

/**
 * A Link whose transaction still exists and is not hidden pays its occurrence.
 */
export const liveLink = sql<boolean>`(${and(
	eq(scheduledTransactionOccurrence.status, "linked"),
	sql`exists (select 1 from ${transaction} as ${sql.identifier("linked_transaction")} where ${and(
		eq(
			linkedTransaction.id,
			scheduledTransactionOccurrence.linkedTransactionId,
		),
		eq(linkedTransaction.isHidden, false),
	)})`,
)})`.mapWith(Boolean);

/**
 * The linked transaction id when the occurrence has a `liveLink`, or null.
 * `resolveMonth` selects this so its Links share the recorded tier's
 * visibility rule.
 */
const liveLinkedTransactionId = sql<
	string | null
>`case when ${liveLink} then ${scheduledTransactionOccurrence.linkedTransactionId} else null end`;

/**
 * Queries the visible ledger rows of the schedules in `postedRows` once and
 * pairs them with those recorded `posted` dates (`withPostedFor`): per
 * schedule, the row each posted date still has. When two rows pair with one
 * date, the row still on that date wins, then the earliest. Schedules with
 * none are absent.
 */
function loadPostedRows(
	db: DbExecutor,
	postedRows: readonly RecordedPostedOccurrence[],
): Map<string, Map<Day, OccurrenceLedgerRow>> {
	const bySchedule = new Map<string, Map<Day, OccurrenceLedgerRow>>();
	if (postedRows.length === 0) return bySchedule;
	const schedules = new Map<string, { accountId: string }>();
	const posted = new Map<string, Day[]>();
	for (const { scheduleId, accountId, date } of postedRows) {
		schedules.set(scheduleId, { accountId });
		const list = posted.get(scheduleId);
		if (list) list.push(date);
		else posted.set(scheduleId, [date]);
	}
	const rows = db
		.select(ledgerColumns)
		.from(transaction)
		.where(
			and(
				inArray(transaction.scheduledTransactionId, [...posted.keys()]),
				eq(transaction.isHidden, false),
			),
		)
		.all();
	const paired = withPostedFor(rows, schedules, posted).sort(
		(a, b) =>
			Number(b.date === b.postedFor) - Number(a.date === a.postedFor) ||
			a.date.localeCompare(b.date) ||
			a.id.localeCompare(b.id),
	);
	for (const { postedFor, ...row } of paired) {
		if (row.scheduledTransactionId === null || postedFor === null) continue;
		let dates = bySchedule.get(row.scheduledTransactionId);
		if (!dates) {
			dates = new Map();
			bySchedule.set(row.scheduledTransactionId, dates);
		}
		if (!dates.has(postedFor)) dates.set(postedFor, row);
	}
	return bySchedule;
}

interface RecordedOccurrenceRow {
	status: ScheduledOccurrenceStatus;
	linkedTransactionId: string | null;
}

const OPEN: RecordedOccurrenceState = { kind: "open" };
const OFF_SCHEDULE: RecordedOccurrenceState = { kind: "off_schedule" };
const SKIPPED: RecordedOccurrenceState = { kind: "skipped" };

/**
 * Loads the recorded tier of `schedules`' occurrences in a few batch queries.
 * With `after`, it reads only the records after it, plus every recorded
 * `posted` date so posted rows still pair against all of them (#407's
 * bounded query). See `RecordedOccurrences` for the invariants.
 */
export function loadRecordedOccurrences(
	db: DbExecutor,
	schedules: readonly OccurrenceSchedule[],
	options: { after?: Day } = {},
): RecordedOccurrences {
	const { after } = options;
	const inWindow = (date: Day) => after === undefined || date > after;
	const scheduleById = new Map(
		schedules.map((schedule) => [schedule.id, schedule]),
	);
	const records =
		scheduleById.size === 0
			? []
			: db
					.select({
						scheduleId: scheduledTransactionOccurrence.scheduledTransactionId,
						date: scheduledTransactionOccurrence.occurrenceDate,
						status: scheduledTransactionOccurrence.status,
						linkedTransactionId:
							scheduledTransactionOccurrence.linkedTransactionId,
					})
					.from(scheduledTransactionOccurrence)
					.where(
						and(
							inArray(scheduledTransactionOccurrence.scheduledTransactionId, [
								...scheduleById.keys(),
							]),
							after === undefined
								? undefined
								: or(
										eq(scheduledTransactionOccurrence.status, "posted"),
										gt(scheduledTransactionOccurrence.occurrenceDate, after),
									),
						),
					)
					.all();

	const recorded = new Map<string, Map<Day, RecordedOccurrenceRow>>();
	const posted: RecordedPostedOccurrence[] = [];
	const postedInWindow = new Set<string>();
	const linkedIds: string[] = [];
	for (const { scheduleId, date, ...record } of records) {
		const schedule = scheduleById.get(scheduleId);
		if (!schedule) continue;
		if (record.status === "posted") {
			posted.push({ scheduleId, accountId: schedule.accountId, date });
		}
		if (!inWindow(date)) continue;
		if (record.status === "posted") postedInWindow.add(scheduleId);
		if (record.status === "linked" && record.linkedTransactionId !== null) {
			linkedIds.push(record.linkedTransactionId);
		}
		let dates = recorded.get(scheduleId);
		if (!dates) {
			dates = new Map();
			recorded.set(scheduleId, dates);
		}
		dates.set(date, record);
	}
	// Only schedules with a posted record in the window need their rows; the
	// earlier posted dates load only so those rows pair against all of them.
	const postedRows = loadPostedRows(
		db,
		posted.filter(({ scheduleId }) => postedInWindow.has(scheduleId)),
	);
	const linkedRows = new Map(
		(linkedIds.length === 0
			? []
			: db
					.select(ledgerColumns)
					.from(transaction)
					.where(
						and(
							inArray(transaction.id, linkedIds),
							eq(transaction.isHidden, false),
						),
					)
					.all()
		).map((row) => [row.id, row]),
	);

	function requireSchedule(scheduleId: string): OccurrenceSchedule {
		const schedule = scheduleById.get(scheduleId);
		if (!schedule) {
			throw new Error(`Schedule ${scheduleId} was not loaded`);
		}
		return schedule;
	}

	function stateOf(scheduleId: string, date: Day): RecordedOccurrenceState {
		const schedule = requireSchedule(scheduleId);
		if (!inWindow(date)) {
			throw new RangeError(
				`Occurrence state was loaded only for dates after ${after}, not ${date}`,
			);
		}
		const record = recorded.get(scheduleId)?.get(date);
		if (!record)
			return isUpcomingOccurrence(schedule, date) ? OPEN : OFF_SCHEDULE;
		const stale = isStaleOverride(schedule, date);
		switch (record.status) {
			case "posted": {
				const row = postedRows.get(scheduleId)?.get(date);
				if (row) return { kind: "posted", row };
				return stale ? OFF_SCHEDULE : OPEN;
			}
			case "linked": {
				if (stale) return OFF_SCHEDULE;
				const row =
					record.linkedTransactionId === null
						? undefined
						: linkedRows.get(record.linkedTransactionId);
				return row ? { kind: "linked", row } : OPEN;
			}
			case "skipped":
				return stale ? OFF_SCHEDULE : SKIPPED;
		}
	}

	const resolvedDatesBySchedule = new Map<string, ReadonlySet<Day>>();

	function recordedStates(scheduleId: string) {
		requireSchedule(scheduleId);
		return [...(recorded.get(scheduleId)?.keys() ?? [])].map((date) => ({
			date,
			state: stateOf(scheduleId, date),
		}));
	}

	return {
		stateOf,
		resolvedDates(scheduleId) {
			let dates = resolvedDatesBySchedule.get(scheduleId);
			if (!dates) {
				dates = new Set(
					recordedStates(scheduleId)
						.filter(
							({ state }) =>
								state.kind !== "open" && state.kind !== "off_schedule",
						)
						.map(({ date }) => date),
				);
				resolvedDatesBySchedule.set(scheduleId, dates);
			}
			return dates;
		},
		resolutions(scheduleId) {
			return recordedStates(scheduleId)
				.flatMap(({ date, state }) =>
					state.kind === "posted" || state.kind === "linked"
						? [{ date, state }]
						: [],
				)
				.sort((a, b) => b.date.localeCompare(a.date));
		},
	};
}

/**
 * An unlinked row (Transaction Match or Payee) resolves an occurrence due at
 * most this many days away.
 */
export const RECURRING_MATCH_WINDOW_DAYS = 7;

const transferAccount = alias(financialAccount, "recurring_transfer_account");
const closedAccount = alias(financialAccount, "recurring_closed_account");

/**
 * Whether a schedule's account, transfer destination or any split's transfer
 * destination is closed, so that posting it is refused.
 */
function postsToClosedAccount(db: DbExecutor) {
	const splitDestinationIds = db
		.select({ id: scheduledTransactionSplit.transferAccountId })
		.from(scheduledTransactionSplit)
		.where(
			eq(
				scheduledTransactionSplit.scheduledTransactionId,
				scheduledTransaction.id,
			),
		);
	return sql<boolean>`${exists(
		db
			.select({ id: closedAccount.id })
			.from(closedAccount)
			.where(
				and(
					eq(closedAccount.closed, true),
					or(
						eq(closedAccount.id, scheduledTransaction.accountId),
						eq(closedAccount.id, scheduledTransaction.transferAccountId),
						inArray(closedAccount.id, splitDestinationIds),
					),
				),
			),
	)}`.mapWith(Boolean);
}

const splitAccount = alias(financialAccount, "recurring_split_account");

/**
 * Whether a schedule, or any split line, transfers between a Budget Account and
 * a Tracking Account without a Category, so that posting it is refused where
 * the Budget Mode requires one. Reads the outer query's `financialAccount` and
 * `transferAccount` joins.
 */
function lacksCrossBoundaryCategory(db: DbExecutor, budgetId: string) {
	if (
		!crossBoundaryTransferRequiresCategory(requireBudget(db, budgetId).mode)
	) {
		return sql<boolean>`0`.mapWith(Boolean);
	}
	const splitWithoutCategory = db
		.select({ id: scheduledTransactionSplit.id })
		.from(scheduledTransactionSplit)
		.innerJoin(
			splitAccount,
			eq(splitAccount.id, scheduledTransactionSplit.transferAccountId),
		)
		.where(
			and(
				eq(
					scheduledTransactionSplit.scheduledTransactionId,
					scheduledTransaction.id,
				),
				isNull(scheduledTransactionSplit.categoryId),
				ne(splitAccount.onBudget, financialAccount.onBudget),
			),
		);
	return sql<boolean>`${or(
		and(
			isNotNull(scheduledTransaction.transferAccountId),
			isNull(scheduledTransaction.categoryId),
			ne(transferAccount.onBudget, financialAccount.onBudget),
		),
		exists(splitWithoutCategory),
	)}`.mapWith(Boolean);
}

/**
 * Every Scheduled Transaction of the budget with its display joins, in id
 * order: the one budget-schedule query the Recurring read model and the
 * automatic tier share.
 */
export function loadBudgetSchedules(db: DbExecutor, budgetId: string) {
	return db
		.select({
			id: scheduledTransaction.id,
			accountId: scheduledTransaction.accountId,
			accountName: financialAccount.name,
			transferAccountName: transferAccount.name,
			frequency: scheduledTransaction.frequency,
			intervalDays: scheduledTransaction.intervalDays,
			nextDate: scheduledTransaction.nextDate,
			endDate: scheduledTransaction.endDate,
			anchorDay: scheduledTransaction.anchorDay,
			status: scheduledTransaction.status,
			amount: scheduledTransaction.amount,
			payeeId: scheduledTransaction.payeeId,
			payeeName: payee.name,
			categoryName: category.name,
			cannotPost: postsToClosedAccount(db),
			needsCategory: lacksCrossBoundaryCategory(db, budgetId),
		})
		.from(scheduledTransaction)
		.innerJoin(
			financialAccount,
			eq(financialAccount.id, scheduledTransaction.accountId),
		)
		.leftJoin(
			transferAccount,
			eq(transferAccount.id, scheduledTransaction.transferAccountId),
		)
		.leftJoin(payee, eq(payee.id, scheduledTransaction.payeeId))
		.leftJoin(category, eq(category.id, scheduledTransaction.categoryId))
		.where(eq(financialAccount.budgetId, budgetId))
		.orderBy(asc(scheduledTransaction.id))
		.all();
}

/** An `OccurrenceSchedule` with the names the Recurring page shows. */
export type BudgetSchedule = ReturnType<typeof loadBudgetSchedules>[number];

/** One occurrence due in the month `resolveMonth` resolved. */
export interface ResolvedOccurrence {
	schedule: BudgetSchedule;
	dueDate: Day;
	/**
	 * The Skip or Link recorded for it, if any. A Link whose transaction is
	 * hidden or deleted stays here while its state falls back to `auto` or
	 * `open`.
	 */
	override: RecurringOccurrenceOverride | null;
	/** Never `off_schedule`: the month holds only occurrences of the schedule. */
	state: OccurrenceState;
}

type LedgerRow = OccurrenceLedgerRow & {
	/** For a linked row: the recorded occurrence it was posted for. */
	postedFor: Day | null;
};

interface MonthOccurrence {
	schedule: BudgetSchedule;
	dueDate: Day;
	/**
	 * Skipped or Linked on the Recurring page. A Skip never resolves and is
	 * never Missed; a Link whose transaction is gone resolves automatically.
	 */
	override: RecurringOccurrenceOverride | null;
	resolution: { row: LedgerRow; via: RecurringResolutionSource } | null;
}

interface RecordedOccurrenceListing {
	date: Day;
	status: ScheduledOccurrenceStatus;
	liveLinkedTransactionId: string | null;
}

/** Every recorded occurrence of the schedules, whatever their status, by schedule. */
function loadRecordedOccurrenceListings(
	db: DbExecutor,
	scheduleIds: string[],
): Map<string, RecordedOccurrenceListing[]> {
	const bySchedule = new Map<string, RecordedOccurrenceListing[]>();
	if (scheduleIds.length === 0) return bySchedule;
	const rows = db
		.select({
			scheduleId: scheduledTransactionOccurrence.scheduledTransactionId,
			date: scheduledTransactionOccurrence.occurrenceDate,
			status: scheduledTransactionOccurrence.status,
			liveLinkedTransactionId,
		})
		.from(scheduledTransactionOccurrence)
		.where(
			inArray(
				scheduledTransactionOccurrence.scheduledTransactionId,
				scheduleIds,
			),
		)
		.all();
	for (const { scheduleId, ...occurrence } of rows) {
		const list = bySchedule.get(scheduleId);
		if (list) list.push(occurrence);
		else bySchedule.set(scheduleId, [occurrence]);
	}
	return bySchedule;
}

/**
 * Ledger rows that can resolve an occurrence: the visible rows dated from
 * `from` through `through`, linked or not. Hidden rows stay out, as they do
 * everywhere in the ledger, and Pending Transactions live outside it, so
 * neither resolves one. A linked row whose date was edited out of the range no
 * longer resolves its occurrence.
 */
function loadLedgerRows(
	db: DbExecutor,
	budgetId: string,
	from: Day,
	through: Day,
): OccurrenceLedgerRow[] {
	return db
		.select(ledgerColumns)
		.from(transaction)
		.innerJoin(financialAccount, eq(financialAccount.id, transaction.accountId))
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				eq(transaction.isHidden, false),
				between(transaction.date, from, through),
			),
		)
		.all();
}

/** The ledger rows with these ids, wherever they are dated. */
function loadLedgerRowsById(
	db: DbExecutor,
	budgetId: string,
	ids: string[],
): OccurrenceLedgerRow[] {
	if (ids.length === 0) return [];
	return db
		.select(ledgerColumns)
		.from(transaction)
		.innerJoin(financialAccount, eq(financialAccount.id, transaction.accountId))
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				inArray(transaction.id, ids),
			),
		)
		.all();
}

/**
 * Drops the records whose recorded state is `off_schedule`: an Active
 * schedule's Skips, Links and orphaned posts due on or after `nextDate` that
 * are no longer occurrences of it (its cadence was edited since), so they
 * neither show nor hold a linked transaction. A posted record whose ledger row
 * is still live stays as history. Only schedules with a stale-looking record
 * load their recorded tier.
 */
function withoutStaleOverrides(
	db: DbExecutor,
	recorded: Map<string, RecordedOccurrenceListing[]>,
	schedules: readonly BudgetSchedule[],
): Map<string, RecordedOccurrenceListing[]> {
	const suspect = schedules.filter((schedule) =>
		(recorded.get(schedule.id) ?? []).some(({ date }) =>
			isStaleOverride(schedule, date),
		),
	);
	if (suspect.length === 0) return recorded;
	const states = loadRecordedOccurrences(db, suspect);
	const suspectIds = new Set(suspect.map(({ id }) => id));
	return new Map(
		[...recorded].map(([scheduleId, list]) => [
			scheduleId,
			suspectIds.has(scheduleId)
				? list.filter(
						({ date }) =>
							states.stateOf(scheduleId, date).kind !== "off_schedule",
					)
				: list,
		]),
	);
}

/**
 * Whether the ledger row is confirmed (cleared or reviewed). Only confirmed
 * rows resolve an occurrence automatically; an unconfirmed resolving row
 * leaves its occurrence awaiting confirmation.
 */
export function isConfirmed(row: OccurrenceLedgerRow): boolean {
	return row.cleared || row.reviewStatus === "reviewed";
}

/** What the unlinked tiers (Transaction Match, Payee) ask of every row. */
function isUnlinkedCandidate(
	schedule: BudgetSchedule,
	row: LedgerRow,
): boolean {
	return (
		schedule.status === "active" &&
		schedule.payeeId !== null &&
		row.payeeId === schedule.payeeId &&
		row.scheduledTransactionId === null &&
		row.entryKind === "normal" &&
		isConfirmed(row)
	);
}

interface ResolutionTier {
	via: RecurringResolutionSource;
	accepts(occurrence: MonthOccurrence, row: LedgerRow): boolean;
}

/**
 * Resolution order. Paused and Ended schedules only keep the rows linked to
 * them; only Active schedules look further, and only at confirmed rows (an
 * unconfirmed one would not change the status anyway).
 */
const RESOLUTION_TIERS: ResolutionTier[] = [
	{
		via: "schedule",
		accepts: ({ schedule, dueDate }, row) =>
			row.scheduledTransactionId === schedule.id && row.postedFor === dueDate,
	},
	{
		// A bank row adopted by the user's own unlinked entry for the Payee.
		via: "transaction_match",
		accepts: ({ schedule, dueDate }, row) =>
			isUnlinkedCandidate(schedule, row) &&
			row.matchState === "matched" &&
			row.accountId === schedule.accountId &&
			row.amount === schedule.amount &&
			dayDistance(row.date, dueDate) <= RECURRING_MATCH_WINDOW_DAYS,
	},
	{
		via: "payee",
		accepts: ({ schedule, dueDate }, row) =>
			isUnlinkedCandidate(schedule, row) &&
			Math.sign(row.amount) === Math.sign(schedule.amount) &&
			row.amount !== 0 &&
			dayDistance(row.date, dueDate) <= RECURRING_MATCH_WINDOW_DAYS,
	},
];

/**
 * Pairs still-unresolved occurrences with unclaimed rows the tier accepts.
 * Each row resolves at most one occurrence. `reachable` holds every occurrence
 * a loaded row could reach, including those too far from the month to compete.
 *
 * Between schedules, an exact amount wins: a row with the expected amount of
 * any reachable occurrence of one schedule never pays another schedule's
 * occurrence as an amount change. Within those pairs, resolves as many occurrences as possible,
 * then prefers rows with the expected amount, then the nearest dates: a nearer
 * row never leaves another of its schedule's occurrences unresolved when a
 * different pairing would resolve both.
 */
function resolveTier(
	occurrences: MonthOccurrence[],
	reachable: MonthOccurrence[],
	rows: LedgerRow[],
	tier: ResolutionTier,
	claimed: Set<string>,
): void {
	const open = occurrences.filter(
		({ resolution, override }) => !resolution && override !== "skipped",
	);
	const free = rows.filter(({ id }) => !claimed.has(id));
	const isExact = (occurrence: MonthOccurrence, row: LedgerRow) =>
		row.amount === occurrence.schedule.amount && tier.accepts(occurrence, row);
	// The schedules each row pays exactly, whether or not that occurrence is
	// still open, or even competes in this view.
	const exactFor = free.map(
		(row) =>
			new Set(
				reachable
					.filter((occurrence) => isExact(occurrence, row))
					.map(({ schedule }) => schedule.id),
			),
	);
	const pairs = (occurrence: MonthOccurrence, row: LedgerRow, index: number) =>
		tier.accepts(occurrence, row) &&
		(row.amount === occurrence.schedule.amount ||
			[...exactFor[index]].every((id) => id === occurrence.schedule.id));
	const edges = open.map((occurrence) =>
		free.flatMap((row, index) =>
			pairs(occurrence, row, index) ? [{ index, occurrence, row }] : [],
		),
	);
	const distances = edges
		.flat()
		.map(({ occurrence, row }) => dayDistance(row.date, occurrence.dueDate));
	// Any amount mismatch costs more than every date distance together.
	const mismatch =
		1 + Math.max(0, ...distances) * Math.min(open.length, free.length);
	const cost = edges.map((list) =>
		list.map(
			({ occurrence, row }) =>
				(row.amount === occurrence.schedule.amount ? 0 : mismatch) +
				dayDistance(row.date, occurrence.dueDate),
		),
	);
	const assignment = minCostMaximumMatching(
		edges.map((list) => list.map(({ index }) => index)),
		cost,
		free.length,
	);
	assignment.forEach((rowIndex, occurrenceIndex) => {
		if (rowIndex === null) return;
		const row = free[rowIndex];
		open[occurrenceIndex].resolution = { row, via: tier.via };
		claimed.add(row.id);
	});
}

function neighbouringMonths(month: Month): Month[] {
	return [-1, 0, 1].flatMap((delta) => {
		try {
			return [addMonths(month, delta)];
		} catch {
			return [];
		}
	});
}

/** The `OccurrenceState` the month's matching left an occurrence in. */
function monthStateOf({
	override,
	resolution,
}: MonthOccurrence): OccurrenceState {
	if (override === "skipped") return SKIPPED;
	if (!resolution) return OPEN;
	const { postedFor: _postedFor, ...row } = resolution.row;
	switch (resolution.via) {
		case "schedule":
			return { kind: "posted", row };
		case "link":
			return { kind: "linked", row };
		case "transaction_match":
		case "payee":
			return { kind: "auto", via: resolution.via, row };
	}
}

/**
 * The automatic tier: every occurrence of the budget's schedules due in
 * `month`, with its full `OccurrenceState`, as the Recurring page shows it.
 *
 * Occurrences up to `RECURRING_MATCH_WINDOW_DAYS` outside the month compete
 * for the same rows, so a row near a month boundary resolves the same
 * occurrence in either month. Recorded Skips and live Links apply first, then
 * each tier (posted row, Transaction Match, Payee) pairs open occurrences with
 * unclaimed rows by global min-cost matching, so one row never pays two
 * occurrences. Posted rows pair only against the rows dated from two weeks
 * before the month's first day to two weeks after its last (unlike
 * `loadRecordedOccurrences`, which pairs against all of them). Never writes.
 */
export function resolveMonth(
	db: DbExecutor,
	budgetId: string,
	month: Month,
): ResolvedOccurrence[] {
	const first = `${month}-01`;
	const last = lastDayOfMonth(month);
	// Occurrences just outside the month compete for the same rows, so a
	// row near a month boundary resolves the same occurrence in either view.
	const from = addDays(first, -RECURRING_MATCH_WINDOW_DAYS);
	const through = addDays(last, RECURRING_MATCH_WINDOW_DAYS);
	// The rows those occurrences can reach, and every occurrence those rows
	// can reach: the exact-amount rule must see an occurrence a row pays
	// exactly even when it is too far from the month to compete.
	const rowsFrom = addDays(from, -RECURRING_MATCH_WINDOW_DAYS);
	const rowsThrough = addDays(through, RECURRING_MATCH_WINDOW_DAYS);
	const reachFrom = addDays(rowsFrom, -RECURRING_MATCH_WINDOW_DAYS);
	const reachThrough = addDays(rowsThrough, RECURRING_MATCH_WINDOW_DAYS);
	// (Four weeks either side, so the neighbouring months below cover it.)

	const schedules = loadBudgetSchedules(db, budgetId);
	const scheduleById = new Map(schedules.map((row) => [row.id, row]));
	const recorded = withoutStaleOverrides(
		db,
		loadRecordedOccurrenceListings(
			db,
			schedules.map(({ id }) => id),
		),
		schedules,
	);
	const posted = new Map(
		[...recorded].map(([scheduleId, list]) => [
			scheduleId,
			list.filter(({ status }) => status === "posted").map(({ date }) => date),
		]),
	);
	const occurrences = new Map<string, MonthOccurrence>();
	const reachable = new Map<string, MonthOccurrence>();
	const add = (schedule: BudgetSchedule, dueDate: Day) => {
		const key = occurrenceKey(schedule.id, dueDate);
		if (dueDate < reachFrom || dueDate > reachThrough || reachable.has(key)) {
			return;
		}
		const occurrence: MonthOccurrence = {
			schedule,
			dueDate,
			override: null,
			resolution: null,
		};
		reachable.set(key, occurrence);
		if (dueDate >= from && dueDate <= through) {
			occurrences.set(key, occurrence);
		}
	};
	for (const schedule of schedules) {
		for (const nearMonth of neighbouringMonths(month)) {
			for (const dueDate of expandOccurrencesInMonth(schedule, nearMonth)) {
				add(schedule, dueDate);
			}
		}
		for (const { date } of recorded.get(schedule.id) ?? []) {
			add(schedule, date);
		}
	}

	// Skips and Links recorded on the Recurring page apply before any
	// automatic matching, and a linked row resolves nothing else. A Link
	// whose transaction was deleted (or hidden) resolves automatically again.
	const links = [...recorded].flatMap(([scheduleId, list]) =>
		list.flatMap(({ date, liveLinkedTransactionId }) =>
			liveLinkedTransactionId !== null
				? [{ scheduleId, date, transactionId: liveLinkedTransactionId }]
				: [],
		),
	);
	const linkedRows = new Map(
		loadLedgerRowsById(
			db,
			budgetId,
			links.map(({ transactionId }) => transactionId),
		).map((row) => [row.id, { ...row, postedFor: null }]),
	);
	const claimed = new Set(links.map(({ transactionId }) => transactionId));
	for (const { scheduleId, date, transactionId } of links) {
		const occurrence = reachable.get(occurrenceKey(scheduleId, date));
		const row = linkedRows.get(transactionId);
		if (occurrence && row) occurrence.resolution = { row, via: "link" };
	}
	for (const [scheduleId, list] of recorded) {
		for (const { date, status } of list) {
			const occurrence = reachable.get(occurrenceKey(scheduleId, date));
			if (occurrence && status !== "posted") occurrence.override = status;
		}
	}
	const competing = [...reachable.values()].filter(
		({ override, resolution }) =>
			override !== "skipped" && resolution?.via !== "link",
	);

	const rows = withPostedFor(
		loadLedgerRows(db, budgetId, rowsFrom, rowsThrough),
		scheduleById,
		posted,
	);
	// A stable order, so equally good pairings always resolve the same way.
	const candidates = [...occurrences.values()].sort(
		(a, b) =>
			a.dueDate.localeCompare(b.dueDate) ||
			a.schedule.id.localeCompare(b.schedule.id),
	);
	rows.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
	for (const tier of RESOLUTION_TIERS) {
		resolveTier(candidates, competing, rows, tier, claimed);
	}
	return candidates
		.filter(({ dueDate }) => dueDate >= first && dueDate <= last)
		.map((occurrence) => ({
			schedule: occurrence.schedule,
			dueDate: occurrence.dueDate,
			override: occurrence.override,
			state: monthStateOf(occurrence),
		}));
}

/**
 * The full state of one occurrence: the recorded tier first, and the month's
 * automatic tier (`resolveMonth`) only when that is `open`.
 *
 * Cost: when the recorded state is `open`, this runs the global min-cost
 * matching over every schedule of the budget in the date's month
 * neighbourhood, as `resolveMonth` does. That is inherent: whether a row pays
 * this occurrence depends on every other occurrence competing for it, so a
 * per-occurrence check would let one row pay two. Otherwise it costs only the
 * recorded tier's few batch queries for this schedule.
 */
export function resolveOccurrence(
	db: DbExecutor,
	budgetId: string,
	schedule: OccurrenceSchedule,
	date: Day,
): OccurrenceState {
	const recorded = loadRecordedOccurrences(db, [schedule]).stateOf(
		schedule.id,
		date,
	);
	if (recorded.kind !== "open") return recorded;
	return (
		resolveMonth(db, budgetId, monthFromDay(date)).find(
			(occurrence) =>
				occurrence.schedule.id === schedule.id && occurrence.dueDate === date,
		)?.state ?? recorded
	);
}

function nearest(dates: Day[], date: Day): Day | undefined {
	return dates.reduce<Day | undefined>(
		(best, candidate) =>
			best === undefined ||
			dayDistance(candidate, date) < dayDistance(best, date) ||
			(dayDistance(candidate, date) === dayDistance(best, date) &&
				candidate < best)
				? candidate
				: best,
		undefined,
	);
}

/**
 * Ties each linked row in its schedule's account to the one recorded
 * occurrence it was posted for, independent of the viewed month: the
 * occurrence on its date or, for rows whose date was edited, one without a row
 * on its own date. A schedule's edited rows share those occurrences out
 * together, nearest dates first, so two of them never take the same one while
 * another stays free. So an old occurrence's row never pays a later one. Only
 * rows near the viewed month are loaded, so a recorded occurrence far outside
 * it counts as without a row on its own date.
 */
function withPostedFor<T extends PostedLedgerRowCandidate>(
	rows: T[],
	schedules: ReadonlyMap<string, { accountId: string }>,
	recorded: ReadonlyMap<string, Day[]>,
): (T & { postedFor: Day | null })[] {
	const isLinked = (row: T) =>
		row.scheduledTransactionId !== null &&
		schedules.get(row.scheduledTransactionId)?.accountId === row.accountId;
	const onOwnDate = new Set(
		rows
			.filter(isLinked)
			.map((row) => occurrenceKey(row.scheduledTransactionId ?? "", row.date)),
	);
	const postedFor = new Map<string, Day | null>();
	const edited = new Map<string, T[]>();
	for (const row of rows) {
		const scheduleId = row.scheduledTransactionId;
		if (!isLinked(row) || scheduleId === null) continue;
		if (recorded.get(scheduleId)?.includes(row.date as Day)) {
			postedFor.set(row.id, row.date as Day);
		} else {
			edited.set(scheduleId, [...(edited.get(scheduleId) ?? []), row]);
		}
	}
	for (const [scheduleId, scheduleRows] of edited) {
		scheduleRows.sort(
			(a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
		);
		const dates = recorded.get(scheduleId) ?? [];
		const open = dates.filter(
			(date) => !onOwnDate.has(occurrenceKey(scheduleId, date)),
		);
		const assignment = minCostMaximumMatching(
			scheduleRows.map(() => open.map((_, index) => index)),
			scheduleRows.map((row) =>
				open.map((date) => dayDistance(date, row.date as Day)),
			),
			open.length,
		);
		scheduleRows.forEach((row, index) => {
			const openIndex = assignment[index];
			postedFor.set(
				row.id,
				openIndex === null
					? (nearest(dates, row.date as Day) ?? null)
					: open[openIndex],
			);
		});
	}
	return rows.map((row) => ({
		...row,
		postedFor: postedFor.get(row.id) ?? null,
	}));
}

/**
 * Among the matchings of left nodes to right nodes with the most pairs, one
 * with the least total cost (successive shortest augmenting paths). `adjacent`
 * lists each left node's right nodes, and `cost` their costs. Returns each left
 * node's right node, or null. Ties resolve by input order.
 */
function minCostMaximumMatching(
	adjacent: number[][],
	cost: number[][],
	rightCount: number,
): (number | null)[] {
	const leftOf: (number | null)[] = Array(rightCount).fill(null);
	const rightOf: (number | null)[] = adjacent.map(() => null);
	const edgeCost = (left: number, right: number) =>
		cost[left][adjacent[left].indexOf(right)];
	for (;;) {
		// Bellman-Ford from every unmatched left node over the residual graph:
		// unmatched edges forward at their cost, matched ones back at minus it.
		const leftDistance = rightOf.map((right) =>
			right === null ? 0 : Number.POSITIVE_INFINITY,
		);
		const rightDistance: number[] = Array(rightCount).fill(
			Number.POSITIVE_INFINITY,
		);
		const via: (number | null)[] = Array(rightCount).fill(null);
		for (let changed = true; changed; ) {
			changed = false;
			adjacent.forEach((rights, left) => {
				if (leftDistance[left] === Number.POSITIVE_INFINITY) return;
				rights.forEach((right, index) => {
					if (rightOf[left] === right) return;
					const distance = leftDistance[left] + cost[left][index];
					if (distance < rightDistance[right]) {
						rightDistance[right] = distance;
						via[right] = left;
						changed = true;
					}
				});
			});
			leftOf.forEach((left, right) => {
				if (left === null) return;
				const distance = rightDistance[right] - edgeCost(left, right);
				if (distance < leftDistance[left]) {
					leftDistance[left] = distance;
					changed = true;
				}
			});
		}
		let end: number | null = null;
		for (let right = 0; right < rightCount; right++) {
			if (
				leftOf[right] === null &&
				rightDistance[right] < Number.POSITIVE_INFINITY &&
				(end === null || rightDistance[right] < rightDistance[end])
			) {
				end = right;
			}
		}
		if (end === null) return rightOf;
		// Augment: flip every edge on the path back to an unmatched left node.
		for (let right: number | null = end; right !== null; ) {
			const left = via[right] as number;
			const previous = rightOf[left];
			rightOf[left] = right;
			leftOf[right] = left;
			right = previous;
		}
	}
}

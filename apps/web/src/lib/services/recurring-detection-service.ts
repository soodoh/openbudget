import {
	and,
	asc,
	between,
	eq,
	isNotNull,
	isNull,
	ne,
	notExists,
} from "drizzle-orm";
import {
	category,
	financialAccount,
	payee,
	recurringDetectionDismissal,
	scheduledTransaction,
	scheduledTransactionOccurrence,
	transaction,
	transactionSplit,
} from "@/db/schema";
import {
	addMonths,
	clampDayToMonth,
	type Day,
	DETECTED_RECURRING_FREQUENCIES,
	type DetectedRecurringFrequency,
	dayDistance,
	isSystemPayeeName,
	monthFromDay,
	type ScheduleFrequency,
} from "../contracts/common";
import type { DetectedRecurringCandidateDto } from "../contracts/recurring";
import {
	averageIntervalDays,
	getTodayInTimezone,
	usesAnchorDay,
} from "../planning/occurrences";
import { liveLink } from "./occurrence-state";
import { type DbExecutor, requireBudget } from "./payee-service";
import { dayOfMonth } from "./scheduled-transaction-service";

/** A stream needs at least this many transactions to be proposed. */
const MIN_DETECTED_TRANSACTIONS = 3;

/** How far back detection reads for every cadence but yearly. */
const DETECTION_LOOKBACK_MONTHS = 18;

/**
 * Three yearly transactions, and up to a year until the next one is due,
 * span more than three years: so yearly streams read back 38 months, and a
 * steady one stays proposed from its third transaction on.
 */
const YEARLY_DETECTION_LOOKBACK_MONTHS = 38;

/**
 * A varying stream may leave out one isolated off-cadence row (such as a
 * one-off fee) for every this many rows on its cadence.
 */
const ROWS_PER_SKIPPED_ROW = 6;

/**
 * A stream's amounts vary narrowly when the largest is at most this fraction
 * above the smallest (by magnitude); only then is `autoPost` suggested.
 */
const NARROW_AMOUNT_VARIANCE = 0.05;

/**
 * Every gap between a stream's consecutive transactions, and from the latest
 * one to today, falls within `minGap`..`maxGap` days. The ranges are disjoint,
 * so a stream fits at most one cadence, and each allows for weekends and month
 * lengths moving a charge a few days.
 */
const CADENCES: Record<
	DetectedRecurringFrequency,
	{ minGap: number; maxGap: number; lookbackMonths: number }
> = {
	weekly: { minGap: 5, maxGap: 9, lookbackMonths: DETECTION_LOOKBACK_MONTHS },
	biweekly: {
		minGap: 12,
		maxGap: 16,
		lookbackMonths: DETECTION_LOOKBACK_MONTHS,
	},
	monthly: {
		minGap: 26,
		maxGap: 35,
		lookbackMonths: DETECTION_LOOKBACK_MONTHS,
	},
	every_3_months: {
		minGap: 80,
		maxGap: 101,
		lookbackMonths: DETECTION_LOOKBACK_MONTHS,
	},
	yearly: {
		minGap: 351,
		maxGap: 380,
		lookbackMonths: YEARLY_DETECTION_LOOKBACK_MONTHS,
	},
};

/**
 * Whether a schedule's interval falls within a stream's cadence, which it
 * takes to cover that stream.
 */
export function scheduleFitsCadence(
	schedule: { frequency: ScheduleFrequency; intervalDays: number | null },
	cadence: DetectedRecurringFrequency,
): boolean {
	const days = averageIntervalDays(schedule.frequency, schedule.intervalDays);
	const { minGap, maxGap } = CADENCES[cadence];
	return days !== null && days >= minGap && days <= maxGap;
}

type DetectionRow = ReturnType<typeof loadDetectionRows>[number];

type PayeeSchedule = ReturnType<typeof loadPayeeSchedules>[number];

/** Which of a Payee's transactions a stream holds. */
type AmountBucket =
	| { kind: "exact"; amount: number }
	/** The Payee's transactions of this sign left over by its exact streams. */
	| { kind: "varying"; sign: number };

interface Stream {
	frequency: DetectedRecurringFrequency;
	bucket: AmountBucket;
	/** Oldest first. */
	rows: DetectionRow[];
}

/** The fingerprint's amount bucket: the exact amount, or `-*` / `+*`. */
function bucketKey(bucket: AmountBucket): string {
	if (bucket.kind === "exact") return String(bucket.amount);
	return bucket.sign < 0 ? "-*" : "+*";
}

/** The same day `months` months earlier, clamped to that month's last day. */
function monthsBefore(day: Day, months: number): Day {
	return clampDayToMonth(
		addMonths(monthFromDay(day), -months),
		Number(day.slice(8)),
	);
}

/** Payee names match whatever their case or spacing. */
function normalisePayeeName(name: string): string {
	return name.trim().replace(/\s+/g, " ").toLowerCase();
}

function groupBy<T, K>(items: T[], keyOf: (item: T) => K): Map<K, T[]> {
	const groups = new Map<K, T[]>();
	for (const item of items) {
		const key = keyOf(item);
		const group = groups.get(key);
		if (group) group.push(item);
		else groups.set(key, [item]);
	}
	return groups;
}

/**
 * The ledger rows detection reads: visible, normal (not opening or
 * adjustment), non-zero rows with a Payee, dated in the window up to today.
 * Transfers stay out, including split ones, and so do rows a schedule posted
 * or a live Occurrence Link resolves, which are already scheduled, and so do
 * rows with a system Payee: Loan Account interest already posts itself.
 */
function loadDetectionRows(
	db: DbExecutor,
	budgetId: string,
	from: Day,
	today: Day,
) {
	return db
		.select({
			id: transaction.id,
			date: transaction.date,
			amount: transaction.amount,
			payeeId: payee.id,
			payeeName: payee.name,
			accountId: financialAccount.id,
			accountName: financialAccount.name,
			categoryId: category.id,
			categoryName: category.name,
		})
		.from(transaction)
		.innerJoin(financialAccount, eq(financialAccount.id, transaction.accountId))
		.innerJoin(payee, eq(payee.id, transaction.payeeId))
		.leftJoin(category, eq(category.id, transaction.categoryId))
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				eq(transaction.isHidden, false),
				eq(transaction.entryKind, "normal"),
				isNull(transaction.transferTransactionId),
				isNull(transaction.scheduledTransactionId),
				ne(transaction.amount, 0),
				between(transaction.date, from, today),
				notExists(
					db
						.select({ id: transactionSplit.id })
						.from(transactionSplit)
						.where(
							and(
								eq(transactionSplit.transactionId, transaction.id),
								isNotNull(transactionSplit.transferTransactionId),
							),
						),
				),
				notExists(
					db
						.select({
							linkedTransactionId:
								scheduledTransactionOccurrence.linkedTransactionId,
						})
						.from(scheduledTransactionOccurrence)
						.where(
							and(
								eq(
									scheduledTransactionOccurrence.linkedTransactionId,
									transaction.id,
								),
								liveLink,
							),
						),
				),
			),
		)
		.orderBy(asc(transaction.date), asc(transaction.id))
		.all()
		.filter(({ payeeName }) => !isSystemPayeeName(payeeName));
}

/** Every Payee schedule in the budget, whatever its status. */
function loadPayeeSchedules(db: DbExecutor, budgetId: string) {
	return db
		.select({
			payeeName: payee.name,
			amount: scheduledTransaction.amount,
			frequency: scheduledTransaction.frequency,
			intervalDays: scheduledTransaction.intervalDays,
		})
		.from(scheduledTransaction)
		.innerJoin(
			financialAccount,
			eq(financialAccount.id, scheduledTransaction.accountId),
		)
		.innerJoin(payee, eq(payee.id, scheduledTransaction.payeeId))
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				isNull(scheduledTransaction.transferAccountId),
			),
		)
		.orderBy(asc(scheduledTransaction.id))
		.all();
}

/** The pattern fingerprints dismissed in the budget. */
function loadDismissedPatternKeys(
	db: DbExecutor,
	budgetId: string,
): Set<string> {
	return new Set(
		db
			.select({ patternKey: recurringDetectionDismissal.patternKey })
			.from(recurringDetectionDismissal)
			.where(eq(recurringDetectionDismissal.budgetId, budgetId))
			.all()
			.map(({ patternKey }) => patternKey),
	);
}

/** A run of rows on one cadence, linked from its latest row back. */
interface CadenceChain {
	row: DetectionRow;
	previous: CadenceChain | null;
	/** How many rows the chain left out so far. */
	skipped: number;
	/** Total days its rows fall from the dates the cadence expects. */
	drift: number;
	/** Total change in amount from each of its rows to the next. */
	amountChange: number;
}

/**
 * The chain leaving out the fewest rows, then the one drifting least, then
 * the one whose amounts change least, then the first.
 */
function steadiest(chains: CadenceChain[]): CadenceChain | null {
	return chains.reduce<CadenceChain | null>((best, chain) => {
		if (best === null) return chain;
		const difference =
			chain.skipped - best.skipped ||
			chain.drift - best.drift ||
			chain.amountChange - best.amountChange;
		return difference < 0 ? chain : best;
	}, null);
}

/**
 * Days from `date` to the nearest `anchorDay` of a month, clamped in short
 * months. That may be in the month before or after: a bill due on the 1st can
 * post on the 31st.
 */
function daysFromAnchor(date: Day, anchorDay: number): number {
	const month = monthFromDay(date);
	return Math.min(
		...[-1, 0, 1].map((delta) =>
			dayDistance(clampDayToMonth(addMonths(month, delta), anchorDay), date),
		),
	);
}

/** Days from `date` to the nearest of the dates `interval` days apart from `origin`. */
function daysFromInterval(date: Day, origin: Day, interval: number): number {
	const past = dayDistance(origin, date) % interval;
	return Math.min(past, interval - past);
}

/** How many days a date falls from the nearest date a stream is due. */
type DriftOf = (date: Day) => number;

/**
 * The due dates a stream of `rows` on `frequency` may follow: each row's day
 * of month for month-based cadences, and every number of days the cadence
 * allows (bills every 28 or 30 days are monthly too), counted from each row.
 * All are measured from one fixed point, so one bill moved by a weekend
 * doesn't move the dates the others are due.
 */
function possibleDueDates(
	rows: DetectionRow[],
	frequency: DetectedRecurringFrequency,
): DriftOf[] {
	const dates = [...new Set(rows.map(({ date }) => date))];
	const dueDates: DriftOf[] = [];
	if (usesAnchorDay(frequency)) {
		for (const anchorDay of new Set(dates.map(dayOfMonth))) {
			dueDates.push((date) => daysFromAnchor(date, anchorDay));
		}
	}
	const { minGap, maxGap } = CADENCES[frequency];
	for (let interval = minGap; interval <= maxGap; interval++) {
		for (const origin of dates) {
			dueDates.push((date) => daysFromInterval(date, origin, interval));
		}
	}
	return dueDates;
}

/**
 * The steadiest chain on `frequency` for one choice of due dates. A row's
 * drift doesn't depend on the rows before it, so the steadiest chain ending at
 * each row is all that needs keeping.
 */
function findChainOnDueDates(
	rows: DetectionRow[],
	frequency: DetectedRecurringFrequency,
	today: Day,
	driftOf: DriftOf,
): CadenceChain | null {
	const { minGap, maxGap } = CADENCES[frequency];
	/** The steadiest chain ending at each row. */
	const endingAt: (CadenceChain | null)[] = [];
	for (const [index, row] of rows.entries()) {
		const chains: CadenceChain[] = [];
		if (index <= 1) {
			chains.push({
				row,
				previous: null,
				skipped: index,
				drift: driftOf(row.date),
				amountChange: 0,
			});
		}
		for (const skipped of [0, 1]) {
			const previous = endingAt[index - 1 - skipped];
			if (!previous) continue;
			const gap = dayDistance(previous.row.date, row.date);
			if (gap < minGap || gap > maxGap) continue;
			chains.push({
				row,
				previous,
				skipped: previous.skipped + skipped,
				drift: previous.drift + driftOf(row.date),
				amountChange:
					previous.amountChange + Math.abs(row.amount - previous.row.amount),
			});
		}
		endingAt.push(steadiest(chains));
	}
	const complete = [0, 1].flatMap((skipped) => {
		const chain = endingAt[rows.length - 1 - skipped];
		return chain && dayDistance(chain.row.date, today) <= maxGap
			? [{ ...chain, skipped: chain.skipped + skipped }]
			: [];
	});
	return steadiest(complete);
}

/**
 * The steadiest way to read `rows` (oldest first) as one stream on
 * `frequency` that isn't overdue today, leaving out only isolated rows: never
 * two in a row. The caller decides how many it may leave out. Between rows of
 * one date that fit equally well, the later in `rows` stays.
 */
function findCadenceChain(
	rows: DetectionRow[],
	frequency: DetectedRecurringFrequency,
	today: Day,
): CadenceChain | null {
	const chains: CadenceChain[] = [];
	for (const driftOf of possibleDueDates(rows, frequency)) {
		const chain = findChainOnDueDates(rows, frequency, today, driftOf);
		// Due dates only choose which rows to leave out: with no chain, or none
		// left out, the others give the same answer.
		if (!chain || chain.skipped === 0) return chain;
		chains.push(chain);
	}
	return steadiest(chains);
}

/** A chain's rows, oldest first. */
function chainRows(chain: CadenceChain): DetectionRow[] {
	const rows: DetectionRow[] = [];
	for (let link: CadenceChain | null = chain; link; link = link.previous) {
		rows.push(link.row);
	}
	return rows.reverse();
}

/**
 * The cadence `rows` (oldest first) follow, and the rows in its window on it:
 * at least three, every consecutive gap within the cadence's range, and the
 * next one not yet overdue today. A missed period means no consistent
 * cadence, and so does a row off the cadence unless `maySkip` allows leaving
 * it out.
 */
function findCadence(
	rows: DetectionRow[],
	today: Day,
	maySkip: (skipped: number, kept: DetectionRow[]) => boolean,
): Omit<Stream, "bucket"> | null {
	for (const frequency of DETECTED_RECURRING_FREQUENCIES) {
		const from = monthsBefore(today, CADENCES[frequency].lookbackMonths);
		const inWindow = rows.filter(({ date }) => date >= from);
		const chain = findCadenceChain(inWindow, frequency, today);
		if (!chain) continue;
		const kept = chainRows(chain);
		if (kept.length < MIN_DETECTED_TRANSACTIONS) continue;
		if (chain.skipped === 0 || maySkip(chain.skipped, kept)) {
			return { frequency, rows: kept };
		}
	}
	return null;
}

/**
 * Whether a varying stream may leave out `skipped` one-off rows. When the
 * rows it keeps all have one amount, that amount's own stream was off cadence,
 * and proposing it as varying would give it a second fingerprint.
 */
function varyingMaySkip(skipped: number, kept: DetectionRow[]): boolean {
	return (
		skipped * ROWS_PER_SKIPPED_ROW <= kept.length &&
		kept.some(({ amount }) => amount !== kept[0].amount)
	);
}

/**
 * Splits one Payee's same-sign rows into streams. Each exact amount with a
 * consistent cadence is its own stream, so two subscriptions from the same
 * Payee are found apart. The rows left over, if they follow a cadence
 * together, form one more stream of varying amounts (such as a utility bill),
 * which may leave out a few one-off rows.
 */
function findStreams(sign: number, rows: DetectionRow[], today: Day): Stream[] {
	const streams: Stream[] = [];
	const leftover: DetectionRow[] = [];
	const byAmount = [...groupBy(rows, ({ amount }) => amount)].sort(
		([a], [b]) => a - b,
	);
	for (const [amount, list] of byAmount) {
		const found = findCadence(list, today, () => false);
		if (found) streams.push({ ...found, bucket: { kind: "exact", amount } });
		else leftover.push(...list);
	}
	// Of two same-date rows that fit equally well the later stays: the larger,
	// since a one-off is more often a small fee.
	leftover.sort(
		(a, b) =>
			a.date.localeCompare(b.date) ||
			Math.abs(a.amount) - Math.abs(b.amount) ||
			a.id.localeCompare(b.id),
	);
	const varying = findCadence(leftover, today, varyingMaySkip);
	if (varying) streams.push({ ...varying, bucket: { kind: "varying", sign } });
	return streams;
}

/**
 * Drops the streams a schedule for their Payee already covers, which takes
 * the same cadence. A schedule covers the stream of its exact amount; one
 * whose amount no exact stream has (on any cadence) covers the varying stream
 * when its amount lies within that stream's.
 */
function withoutScheduled(
	streams: Stream[],
	schedules: PayeeSchedule[],
): Stream[] {
	const exactAmounts = new Set(
		streams.flatMap(({ bucket }) =>
			bucket.kind === "exact" ? [bucket.amount] : [],
		),
	);
	return streams.filter(({ frequency, bucket, rows }) => {
		const scheduleAmounts = schedules
			.filter((schedule) => scheduleFitsCadence(schedule, frequency))
			.map(({ amount }) => amount);
		if (bucket.kind === "exact") {
			return !scheduleAmounts.includes(bucket.amount);
		}
		const amounts = rows.map(({ amount }) => amount);
		const [min, max] = [Math.min(...amounts), Math.max(...amounts)];
		return !scheduleAmounts.some(
			(amount) => !exactAmounts.has(amount) && amount >= min && amount <= max,
		);
	});
}

function toCandidate(
	payeeKey: string,
	{ frequency, bucket, rows }: Stream,
): DetectedRecurringCandidateDto {
	const latest = rows[rows.length - 1];
	const amounts = rows.map(({ amount }) => amount);
	const magnitudes = amounts.map(Math.abs);
	const smallest = Math.min(...magnitudes);
	return {
		patternKey: JSON.stringify([payeeKey, frequency, bucketKey(bucket)]),
		payeeId: latest.payeeId,
		payeeName: latest.payeeName,
		frequency,
		amount: latest.amount,
		minAmount: Math.min(...amounts),
		maxAmount: Math.max(...amounts),
		suggestedAutoPost:
			Math.max(...magnitudes) - smallest <= smallest * NARROW_AMOUNT_VARIANCE,
		accountId: latest.accountId,
		accountName: latest.accountName,
		categoryId: latest.categoryId,
		categoryName: latest.categoryName,
		history: rows.map(({ id, date, amount }) => ({
			transactionId: id,
			date,
			amount,
		})),
	};
}

/**
 * Deterministic local cadence detection for the Recurring page's Detected
 * Recurring tab (ADR-0006): the same ledger always yields the same
 * candidates, and nothing leaves the server. Payees are told apart by
 * normalised name, as the fingerprint does. Patterns a user dismissed (see
 * `DetectedRecurringService`) are left out for good. Never writes.
 */
export class RecurringDetectionService {
	constructor(private readonly db: DbExecutor) {}

	detect(budgetId: string, now = new Date()): DetectedRecurringCandidateDto[] {
		const { timezone } = requireBudget(this.db, budgetId);
		const today = getTodayInTimezone(timezone, now);
		const rows = loadDetectionRows(
			this.db,
			budgetId,
			monthsBefore(today, YEARLY_DETECTION_LOOKBACK_MONTHS),
			today,
		);
		const schedules = loadPayeeSchedules(this.db, budgetId);
		const groups = groupBy(
			rows,
			(row) => `${Math.sign(row.amount)}|${normalisePayeeName(row.payeeName)}`,
		);
		const candidates = [...groups.values()].flatMap((group) => {
			const payeeKey = normalisePayeeName(group[0].payeeName);
			const sign = Math.sign(group[0].amount);
			const payeeSchedules = schedules.filter(
				(schedule) =>
					normalisePayeeName(schedule.payeeName) === payeeKey &&
					Math.sign(schedule.amount) === sign,
			);
			return withoutScheduled(
				findStreams(sign, group, today),
				payeeSchedules,
			).map((stream) => toCandidate(payeeKey, stream));
		});
		const dismissed = loadDismissedPatternKeys(this.db, budgetId);
		return candidates
			.filter(({ patternKey }) => !dismissed.has(patternKey))
			.sort(
				(a, b) =>
					normalisePayeeName(a.payeeName).localeCompare(
						normalisePayeeName(b.payeeName),
					) ||
					Math.abs(a.amount) - Math.abs(b.amount) ||
					a.patternKey.localeCompare(b.patternKey),
			);
	}
}

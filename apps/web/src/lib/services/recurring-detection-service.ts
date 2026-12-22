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
} from "../contracts/common";
import type { DetectedRecurringCandidateDto } from "../contracts/recurring";
import { getTodayInTimezone } from "../planning/occurrences";
import { liveLink } from "./occurrence-state";
import { type DbExecutor, requireBudget } from "./payee-service";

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
 * A stream's amounts vary narrowly when the largest is at most this fraction
 * above the smallest (by magnitude); only then is `autoPost` suggested.
 */
const NARROW_AMOUNT_VARIANCE = 0.05;

/**
 * Every gap between consecutive transactions, and from the latest one to
 * today, falls within `minGap`..`maxGap` days. The ranges are disjoint, so a
 * stream fits at most one cadence, and each allows for weekends and month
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

type DetectionRow = ReturnType<typeof loadDetectionRows>[number];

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
		.select({ payeeName: payee.name, amount: scheduledTransaction.amount })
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

/**
 * The cadence `rows` (oldest first) follow, and the rows in its window: at
 * least three, every consecutive gap within the cadence's range, and the next
 * one not yet overdue today. A row off the cadence, or a missed period, means
 * no consistent cadence.
 */
function findCadence(
	rows: DetectionRow[],
	today: Day,
): Omit<Stream, "bucket"> | null {
	for (const frequency of DETECTED_RECURRING_FREQUENCIES) {
		const { minGap, maxGap, lookbackMonths } = CADENCES[frequency];
		const from = monthsBefore(today, lookbackMonths);
		const inWindow = rows.filter(({ date }) => date >= from);
		if (inWindow.length < MIN_DETECTED_TRANSACTIONS) continue;
		const latest = inWindow[inWindow.length - 1];
		const consistent =
			dayDistance(latest.date, today) <= maxGap &&
			inWindow.every((row, index) => {
				if (index === 0) return true;
				const gap = dayDistance(inWindow[index - 1].date, row.date);
				return gap >= minGap && gap <= maxGap;
			});
		if (consistent) return { frequency, rows: inWindow };
	}
	return null;
}

/**
 * Splits one Payee's same-sign rows into streams. Each exact amount with a
 * consistent cadence is its own stream, so two subscriptions from the same
 * Payee are found apart. The rows left over, if they follow a cadence
 * together, form one more stream of varying amounts (such as a utility bill).
 */
function findStreams(sign: number, rows: DetectionRow[], today: Day): Stream[] {
	const streams: Stream[] = [];
	const leftover: DetectionRow[] = [];
	const byAmount = [...groupBy(rows, ({ amount }) => amount)].sort(
		([a], [b]) => a - b,
	);
	for (const [amount, list] of byAmount) {
		const found = findCadence(list, today);
		if (found) streams.push({ ...found, bucket: { kind: "exact", amount } });
		else leftover.push(...list);
	}
	leftover.sort(
		(a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
	);
	const varying = findCadence(leftover, today);
	if (varying) streams.push({ ...varying, bucket: { kind: "varying", sign } });
	return streams;
}

/**
 * Drops the streams a schedule for their Payee already covers. A schedule
 * covers the stream of its exact amount; one whose amount no exact stream
 * has covers the varying stream when its amount lies within that stream's.
 */
function withoutScheduled(
	streams: Stream[],
	scheduleAmounts: number[],
): Stream[] {
	const exactAmounts = new Set(
		streams.flatMap(({ bucket }) =>
			bucket.kind === "exact" ? [bucket.amount] : [],
		),
	);
	return streams.filter(({ bucket, rows }) => {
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
			const scheduleAmounts = schedules
				.filter(
					(schedule) =>
						normalisePayeeName(schedule.payeeName) === payeeKey &&
						Math.sign(schedule.amount) === sign,
				)
				.map(({ amount }) => amount);
			return withoutScheduled(
				findStreams(sign, group, today),
				scheduleAmounts,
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

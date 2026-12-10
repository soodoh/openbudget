import { and, asc, between, eq, isNotNull, isNull, ne } from "drizzle-orm";
import {
	category,
	financialAccount,
	payee,
	scheduledTransaction,
	transaction,
} from "@/db/schema";
import {
	addMonths,
	type Day,
	type DetectedRecurringFrequency,
	dayDistance,
	lastDayOfMonth,
	monthFromDay,
} from "../contracts/common";
import type { DetectedRecurringCandidateDto } from "../contracts/recurring";
import { getTodayInTimezone } from "../planning/occurrences";
import { type DbExecutor, requireBudget } from "./payee-service";

/** A stream needs at least this many transactions to be proposed. */
export const MIN_DETECTED_OCCURRENCES = 3;

/** How far back detection reads for every cadence but yearly. */
export const DETECTION_LOOKBACK_MONTHS = 18;

/**
 * Three yearly transactions span two years, more than the 18-month window,
 * so yearly streams read back two years and a month.
 */
export const YEARLY_DETECTION_LOOKBACK_MONTHS = 25;

/**
 * A stream's amounts vary narrowly when the largest is at most this fraction
 * above the smallest (by magnitude); only then is `autoPost` suggested.
 */
export const NARROW_AMOUNT_VARIANCE = 0.05;

interface Cadence {
	frequency: DetectedRecurringFrequency;
	/** Every gap between consecutive transactions falls within these days. */
	minGap: number;
	maxGap: number;
	lookbackMonths: number;
}

/**
 * The gap ranges are disjoint, so a stream fits at most one cadence. Each
 * allows for weekends and month lengths moving a charge a few days.
 */
const CADENCES: readonly Cadence[] = [
	{
		frequency: "weekly",
		minGap: 5,
		maxGap: 9,
		lookbackMonths: DETECTION_LOOKBACK_MONTHS,
	},
	{
		frequency: "biweekly",
		minGap: 12,
		maxGap: 16,
		lookbackMonths: DETECTION_LOOKBACK_MONTHS,
	},
	{
		frequency: "monthly",
		minGap: 26,
		maxGap: 35,
		lookbackMonths: DETECTION_LOOKBACK_MONTHS,
	},
	{
		frequency: "every_3_months",
		minGap: 80,
		maxGap: 101,
		lookbackMonths: DETECTION_LOOKBACK_MONTHS,
	},
	{
		frequency: "yearly",
		minGap: 351,
		maxGap: 380,
		lookbackMonths: YEARLY_DETECTION_LOOKBACK_MONTHS,
	},
];

type DetectionRow = ReturnType<typeof loadDetectionRows>[number];

interface Stream {
	payeeId: string;
	frequency: DetectedRecurringFrequency;
	/** The exact amount, or `-*` / `+*` for the Payee's varying stream. */
	bucket: string;
	/** Oldest first. */
	rows: DetectionRow[];
}

/** The same day `months` months earlier, clamped to that month's last day. */
function monthsBefore(day: Day, months: number): Day {
	const month = addMonths(monthFromDay(day), -months);
	const sameDay = `${month}-${day.slice(8)}`;
	const last = lastDayOfMonth(month);
	return sameDay > last ? last : sameDay;
}

/**
 * The ledger rows detection reads: visible, normal (not opening or
 * adjustment), non-transfer, non-zero rows with a Payee, dated in the window
 * up to today. Rows a schedule posted are already scheduled, so they stay out.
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
			),
		)
		.orderBy(asc(transaction.date), asc(transaction.id))
		.all();
}

/** Every Payee schedule in the budget, whatever its status. */
function loadPayeeSchedules(db: DbExecutor, budgetId: string) {
	return db
		.select({
			payeeId: scheduledTransaction.payeeId,
			amount: scheduledTransaction.amount,
		})
		.from(scheduledTransaction)
		.innerJoin(
			financialAccount,
			eq(financialAccount.id, scheduledTransaction.accountId),
		)
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				isNotNull(scheduledTransaction.payeeId),
				isNull(scheduledTransaction.transferAccountId),
			),
		)
		.orderBy(asc(scheduledTransaction.id))
		.all();
}

/**
 * The cadence `rows` (oldest first) follow, and the rows in its window: at
 * least three, every consecutive gap within the cadence's range. A row off
 * the cadence, or a missed period, means no consistent cadence.
 */
function findCadence(
	rows: DetectionRow[],
	today: Day,
): { frequency: DetectedRecurringFrequency; rows: DetectionRow[] } | null {
	for (const { frequency, minGap, maxGap, lookbackMonths } of CADENCES) {
		const from = monthsBefore(today, lookbackMonths);
		const inWindow = rows.filter(({ date }) => date >= from);
		if (inWindow.length < MIN_DETECTED_OCCURRENCES) continue;
		const consistent = inWindow.every((row, index) => {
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
function findStreams(
	payeeId: string,
	sign: string,
	rows: DetectionRow[],
	today: Day,
): Stream[] {
	const byAmount = new Map<number, DetectionRow[]>();
	for (const row of rows) {
		byAmount.set(row.amount, [...(byAmount.get(row.amount) ?? []), row]);
	}
	const streams: Stream[] = [];
	const leftover: DetectionRow[] = [];
	for (const [amount, list] of [...byAmount].sort(([a], [b]) => a - b)) {
		const found = findCadence(list, today);
		if (found) {
			streams.push({ payeeId, ...found, bucket: String(amount) });
		} else {
			leftover.push(...list);
		}
	}
	leftover.sort(
		(a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
	);
	const varying = findCadence(leftover, today);
	if (varying) streams.push({ payeeId, ...varying, bucket: `${sign}*` });
	return streams;
}

/**
 * Drops the streams a schedule for their Payee already covers: a schedule
 * with a stream's exact amount covers that stream, and any other schedule of
 * the same sign covers the Payee's varying stream.
 */
function withoutScheduled(
	streams: Stream[],
	schedules: { payeeId: string | null; amount: number }[],
	sign: number,
): Stream[] {
	const sameSign = schedules.filter(({ amount }) => Math.sign(amount) === sign);
	const exactBuckets = new Set(
		streams.filter(({ bucket }) => !bucket.endsWith("*")).map((s) => s.bucket),
	);
	return streams.filter(({ bucket }) =>
		bucket.endsWith("*")
			? !sameSign.some(({ amount }) => !exactBuckets.has(String(amount)))
			: !sameSign.some(({ amount }) => String(amount) === bucket),
	);
}

/** Payee names match whatever their case or spacing. */
function normalisePayeeName(name: string): string {
	return name.trim().replace(/\s+/g, " ").toLowerCase();
}

function toCandidate({
	frequency,
	bucket,
	rows,
}: Stream): DetectedRecurringCandidateDto {
	const latest = rows[rows.length - 1];
	const amounts = rows.map(({ amount }) => amount);
	const magnitudes = amounts.map(Math.abs);
	const smallest = Math.min(...magnitudes);
	return {
		patternKey: JSON.stringify([
			normalisePayeeName(latest.payeeName),
			frequency,
			bucket,
		]),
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
		occurrences: rows.map(({ id, date, amount }) => ({
			transactionId: id,
			date,
			amount,
		})),
	};
}

/**
 * Deterministic local cadence detection for the Recurring page's Detected
 * Recurring tab (ADR-0006): the same ledger always yields the same
 * candidates, and nothing leaves the server. Never writes.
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
		const groups = new Map<string, DetectionRow[]>();
		for (const row of rows) {
			const key = `${row.payeeId}|${Math.sign(row.amount)}`;
			groups.set(key, [...(groups.get(key) ?? []), row]);
		}
		const candidates = [...groups.values()].flatMap((group) => {
			const { payeeId, amount } = group[0];
			const sign = Math.sign(amount);
			return withoutScheduled(
				findStreams(payeeId, sign < 0 ? "-" : "+", group, today),
				schedules.filter((schedule) => schedule.payeeId === payeeId),
				sign,
			).map(toCandidate);
		});
		return candidates.sort(
			(a, b) =>
				normalisePayeeName(a.payeeName).localeCompare(
					normalisePayeeName(b.payeeName),
				) ||
				a.payeeId.localeCompare(b.payeeId) ||
				Math.abs(a.amount) - Math.abs(b.amount) ||
				a.patternKey.localeCompare(b.patternKey),
		);
	}
}

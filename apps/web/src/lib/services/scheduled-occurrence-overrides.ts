import { and, eq, gt, inArray, or, sql } from "drizzle-orm";
import { scheduledTransactionOccurrence } from "@/db/schema";
import type { Day } from "../contracts/common";
import type { DbExecutor } from "./payee-service";
import { loadLivePostedOccurrenceDates } from "./recurring-service";

/** A Link whose transaction still exists pays its occurrence. */
export const liveLink = sql`(${scheduledTransactionOccurrence.status} = 'linked' and ${scheduledTransactionOccurrence.linkedTransactionId} is not null)`;

/**
 * A Skip, or a Link whose transaction still exists, resolves its occurrence.
 * A Link whose transaction was deleted has a null `linkedTransactionId` and
 * reverts to automatic resolution. `nextDate` advancement and the scheduled
 * projections share this rule so they cannot drift.
 */
export const resolvedByOverride = or(
	eq(scheduledTransactionOccurrence.status, "skipped"),
	liveLink,
);

/**
 * An occurrence already recorded as posted, or resolved by an override. A
 * posted one can lie on or after `nextDate` once an undo moves `nextDate` back
 * before it or it is entered early; while its posted ledger row still exists,
 * it must neither be posted again nor projected.
 */
const resolvedOccurrence = or(
	eq(scheduledTransactionOccurrence.status, "posted"),
	resolvedByOverride,
);

/**
 * The dates resolved by a Skip, a live Link, or a posted occurrence whose
 * ledger row still exists, per schedule id. With `after`, only dates later
 * than it. Schedules with none are absent. `nextDate` advancement, undo
 * rewind, and the scheduled projections share this function so they cannot
 * drift.
 */
export function loadResolvedOccurrenceDates(
	db: DbExecutor,
	scheduleIds: readonly string[],
	options: { after?: Day } = {},
): Map<string, Set<Day>> {
	const byScheduleId = new Map<string, Set<Day>>();
	if (scheduleIds.length === 0) return byScheduleId;
	const rows = db
		.select({
			scheduleId: scheduledTransactionOccurrence.scheduledTransactionId,
			date: scheduledTransactionOccurrence.occurrenceDate,
			status: scheduledTransactionOccurrence.status,
		})
		.from(scheduledTransactionOccurrence)
		.where(
			and(
				inArray(
					scheduledTransactionOccurrence.scheduledTransactionId,
					scheduleIds as string[],
				),
				options.after === undefined
					? undefined
					: gt(scheduledTransactionOccurrence.occurrenceDate, options.after),
				resolvedOccurrence,
			),
		)
		.all();
	const postedScheduleIds = [
		...new Set(
			rows
				.filter(({ status }) => status === "posted")
				.map(({ scheduleId }) => scheduleId),
		),
	];
	const livePosted =
		postedScheduleIds.length === 0
			? undefined
			: loadLivePostedOccurrenceDates(db, postedScheduleIds);
	for (const { scheduleId, date, status } of rows) {
		if (status === "posted" && !livePosted?.get(scheduleId)?.has(date as Day)) {
			continue;
		}
		const dates = byScheduleId.get(scheduleId) ?? new Set<Day>();
		dates.add(date as Day);
		byScheduleId.set(scheduleId, dates);
	}
	return byScheduleId;
}

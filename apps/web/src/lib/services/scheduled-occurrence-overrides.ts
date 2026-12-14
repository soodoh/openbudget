import { and, asc, eq, gt, inArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import {
	scheduledTransaction,
	scheduledTransactionOccurrence,
	transaction,
} from "@/db/schema";
import type { Day } from "../contracts/common";
import type { DbExecutor } from "./payee-service";
import { resolveLivePostedOccurrenceDates } from "./recurring-service";

const linkedTransaction = alias(transaction, "linked_transaction");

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
 * The Recurring read model selects this so it shares the same visibility rule
 * as `resolvedByOverride`.
 */
export const liveLinkedTransactionId = sql<
	string | null
>`case when ${liveLink} then ${scheduledTransactionOccurrence.linkedTransactionId} else null end`;

/**
 * A Skip, or a Link whose transaction still exists and is not hidden, resolves
 * its occurrence. A Link whose transaction was deleted or hidden reverts to
 * automatic resolution. `nextDate` advancement, auto-post catch-up, and the
 * scheduled projections share this rule so they cannot drift.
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
	// Load candidate overrides after `options.after` alongside all recorded
	// `posted` dates of the requested schedules in one query so `withPostedFor`
	// keeps earlier re-dated posts paired with their own occurrences without a
	// second occurrence query.
	const rows = db
		.select({
			scheduleId: scheduledTransactionOccurrence.scheduledTransactionId,
			accountId: scheduledTransaction.accountId,
			date: scheduledTransactionOccurrence.occurrenceDate,
			status: scheduledTransactionOccurrence.status,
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
					scheduledTransactionOccurrence.scheduledTransactionId,
					scheduleIds as string[],
				),
				options.after === undefined
					? resolvedOccurrence
					: or(
							eq(scheduledTransactionOccurrence.status, "posted"),
							and(
								gt(
									scheduledTransactionOccurrence.occurrenceDate,
									options.after,
								),
								resolvedByOverride,
							),
						),
			),
		)
		.orderBy(
			asc(scheduledTransactionOccurrence.scheduledTransactionId),
			asc(scheduledTransactionOccurrence.occurrenceDate),
		)
		.all();
	const inWindow = (date: string) =>
		options.after === undefined || date > options.after;
	const postedInWindow = new Set<string>();
	for (const { scheduleId, date, status } of rows) {
		if (status === "posted" && inWindow(date)) {
			postedInWindow.add(scheduleId);
		}
	}
	let livePosted: Map<string, Set<Day>> | undefined;
	if (postedInWindow.size > 0) {
		const schedules = new Map<string, { accountId: string }>();
		const posted = new Map<string, Day[]>();
		for (const { scheduleId, accountId, date, status } of rows) {
			if (status !== "posted" || !postedInWindow.has(scheduleId)) continue;
			schedules.set(scheduleId, { accountId });
			const list = posted.get(scheduleId);
			if (list) list.push(date as Day);
			else posted.set(scheduleId, [date as Day]);
		}
		livePosted = resolveLivePostedOccurrenceDates(db, schedules, posted);
	}
	for (const { scheduleId, date, status } of rows) {
		if (!inWindow(date)) continue;
		if (status === "posted" && !livePosted?.get(scheduleId)?.has(date as Day)) {
			continue;
		}
		const dates = byScheduleId.get(scheduleId) ?? new Set<Day>();
		dates.add(date as Day);
		byScheduleId.set(scheduleId, dates);
	}
	return byScheduleId;
}

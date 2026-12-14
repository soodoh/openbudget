import { and, eq, lte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import {
	financialAccount,
	scheduledTransaction,
	scheduledTransactionSplit,
} from "@/db/schema";
import {
	addDays,
	type Day,
	lastDayOfMonth,
	type Month,
} from "../contracts/common";
import { expandOccurrencesInMonth } from "../planning/occurrences";
import type { DbExecutor } from "./payee-service";
import { loadResolvedOccurrenceDates } from "./scheduled-occurrence-overrides";

const NO_DATES: ReadonlySet<Day> = new Set();

/**
 * One categorized line of an active Scheduled Transaction: the schedule
 * itself, or one of its split lines (which replace the schedule's own
 * category and amount). `amount` is signed from the Budget's point of view:
 * negative for money leaving Budget Accounts, positive for money entering
 * them.
 */
export interface ScheduledCategoryLine {
	categoryId: string;
	amount: number;
	schedule: typeof scheduledTransaction.$inferSelect;
	/**
	 * Dates of the schedule resolved by a live posted ledger row, a Skip, or a
	 * live Link. Those occurrences are not projected.
	 */
	resolvedDates: ReadonlySet<Day>;
}

/** The schedule's occurrences in `month` not already resolved by a live post, Skip, or live Link. */
function projectedOccurrencesInMonth(
	{ schedule, resolvedDates }: ScheduledCategoryLine,
	month: Month,
): Day[] {
	const dates = expandOccurrencesInMonth(schedule, month);
	return resolvedDates.size === 0
		? dates
		: dates.filter((date) => !resolvedDates.has(date));
}

/**
 * Every categorized line of the budget's active Scheduled Transactions that
 * moves money into or out of Budget Accounts. Skips uncategorized lines,
 * lines on Tracking Accounts that are not transfers, and transfers between
 * two Budget Accounts or two Tracking Accounts. With `throughMonth`, only
 * schedules whose next occurrence is on or before that month's last day.
 */
export function loadScheduledCategoryLines(
	db: DbExecutor,
	budgetId: string,
	options: { throughMonth?: Month; includeClosedAccounts: boolean },
): ScheduledCategoryLine[] {
	const destination = alias(financialAccount, "schedule_destination");
	const rows = db
		.select({
			schedule: scheduledTransaction,
			sourceOnBudget: financialAccount.onBudget,
			destinationOnBudget: destination.onBudget,
			split: scheduledTransactionSplit,
		})
		.from(scheduledTransaction)
		.innerJoin(
			financialAccount,
			eq(financialAccount.id, scheduledTransaction.accountId),
		)
		.leftJoin(
			scheduledTransactionSplit,
			eq(
				scheduledTransactionSplit.scheduledTransactionId,
				scheduledTransaction.id,
			),
		)
		.leftJoin(
			destination,
			and(
				eq(destination.budgetId, budgetId),
				eq(
					destination.id,
					sql`case when ${scheduledTransactionSplit.id} is null then ${scheduledTransaction.transferAccountId} else ${scheduledTransactionSplit.transferAccountId} end`,
				),
			),
		)
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				options.includeClosedAccounts
					? undefined
					: eq(financialAccount.closed, false),
				eq(scheduledTransaction.status, "active"),
				options.throughMonth
					? lte(
							scheduledTransaction.nextDate,
							lastDayOfMonth(options.throughMonth),
						)
					: undefined,
			),
		)
		.all();
	// Only occurrences on or after a schedule's `nextDate` are projected, so
	// resolved dates before the earliest `nextDate` are never needed.
	const earliestNextDate = rows.reduce<Day | null>(
		(earliest, { schedule }) =>
			earliest === null || schedule.nextDate < earliest
				? schedule.nextDate
				: earliest,
		null,
	);
	const resolvedDates = loadResolvedOccurrenceDates(
		db,
		[...new Set(rows.map(({ schedule }) => schedule.id))],
		earliestNextDate === null ? {} : { after: addDays(earliestNextDate, -1) },
	);
	const lines: ScheduledCategoryLine[] = [];
	for (const { schedule, split, sourceOnBudget, destinationOnBudget } of rows) {
		const line = split ?? schedule;
		if (line.categoryId === null) continue;
		const isTransfer = line.transferAccountId !== null;
		if (
			isTransfer
				? destinationOnBudget === null || destinationOnBudget === sourceOnBudget
				: !sourceOnBudget
		)
			continue;
		lines.push({
			categoryId: line.categoryId,
			amount: sourceOnBudget ? line.amount : -line.amount,
			schedule,
			resolvedDates: resolvedDates.get(schedule.id) ?? NO_DATES,
		});
	}
	return lines;
}

/**
 * Net signed scheduled amount per Category in `month`: each line's amount
 * times its schedule's upcoming occurrences in that month, leaving out
 * those resolved by a live posted ledger row, a Skip, or a live Link.
 */
export function scheduledCategoryNetInMonth(
	lines: readonly ScheduledCategoryLine[],
	month: Month,
): Map<string, number> {
	const occurrenceCounts = new Map<string, number>();
	const net = new Map<string, number>();
	for (const line of lines) {
		let count = occurrenceCounts.get(line.schedule.id);
		if (count === undefined) {
			count = projectedOccurrencesInMonth(line, month).length;
			occurrenceCounts.set(line.schedule.id, count);
		}
		if (count === 0) continue;
		net.set(
			line.categoryId,
			(net.get(line.categoryId) ?? 0) + line.amount * count,
		);
	}
	return net;
}

interface ScheduledOutflowProjection {
	scheduledOutflow: number;
	scheduledCount: number;
	outflowsByDate: Map<Day, number>;
}

export function readScheduledOutflowProjections(
	db: DbExecutor,
	budgetId: string,
	month: Month,
	includeClosedAccounts: boolean,
) {
	const occurrences = new Map<
		string,
		{ dates: Day[]; categories: Set<string> }
	>();
	const plans = new Map<string, ScheduledOutflowProjection>();
	const lines = loadScheduledCategoryLines(db, budgetId, {
		throughMonth: month,
		includeClosedAccounts,
	});
	for (const line of lines) {
		const { schedule, categoryId, amount } = line;
		if (amount >= 0) continue;
		let occurrence = occurrences.get(schedule.id);
		if (!occurrence) {
			occurrence = {
				dates: projectedOccurrencesInMonth(line, month),
				categories: new Set(),
			};
			occurrences.set(schedule.id, occurrence);
		}
		if (occurrence.dates.length === 0) continue;
		const plan = plans.get(categoryId) ?? {
			scheduledOutflow: 0,
			scheduledCount: 0,
			outflowsByDate: new Map<Day, number>(),
		};
		plan.scheduledOutflow += -amount * occurrence.dates.length;
		for (const day of occurrence.dates)
			plan.outflowsByDate.set(
				day,
				(plan.outflowsByDate.get(day) ?? 0) - amount,
			);
		if (!occurrence.categories.has(categoryId)) {
			plan.scheduledCount += occurrence.dates.length;
			occurrence.categories.add(categoryId);
		}
		plans.set(categoryId, plan);
	}
	return plans;
}

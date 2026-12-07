import { and, eq, lte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import {
	financialAccount,
	scheduledTransaction,
	scheduledTransactionSplit,
} from "@/db/schema";
import {
	type Day,
	lastDayOfMonth,
	type Minor,
	type Month,
} from "../contracts/common";
import { expandOccurrencesInMonth } from "../planning/occurrences";
import type { DbExecutor } from "./payee-service";

/**
 * One categorized line of an active Scheduled Transaction as the budget sees
 * it: the split line when the schedule is split, otherwise the schedule
 * itself.
 */
export interface ScheduledCategoryLine {
	schedule: typeof scheduledTransaction.$inferSelect;
	categoryId: string;
	/**
	 * Signed from the budget's side: negative is an outflow. A transfer line
	 * sourced from a Tracking Account into a Budget Account is flipped.
	 */
	amount: Minor;
}

/**
 * The categorized lines of the budget's active Scheduled Transactions. Skips
 * uncategorized lines, schedules on Tracking Accounts, and transfers that stay
 * on one side of the budget boundary. `throughMonth` keeps only schedules
 * whose next occurrence falls on or before that month.
 */
export function loadScheduledCategoryLines(
	db: DbExecutor,
	budgetId: string,
	{
		throughMonth,
		includeClosedAccounts,
	}: { throughMonth?: Month; includeClosedAccounts: boolean },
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
				includeClosedAccounts ? undefined : eq(financialAccount.closed, false),
				eq(scheduledTransaction.status, "active"),
				throughMonth === undefined
					? undefined
					: lte(scheduledTransaction.nextDate, lastDayOfMonth(throughMonth)),
			),
		)
		.all();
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
			schedule,
			categoryId: line.categoryId,
			amount: sourceOnBudget ? line.amount : -line.amount,
		});
	}
	return lines;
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
	for (const { schedule, categoryId, amount } of lines) {
		if (amount >= 0) continue;
		let occurrence = occurrences.get(schedule.id);
		if (!occurrence) {
			occurrence = {
				dates: expandOccurrencesInMonth(schedule, month),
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

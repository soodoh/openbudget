import { and, eq, lte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import {
	financialAccount,
	scheduledTransaction,
	scheduledTransactionSplit,
} from "@/db/schema";
import { type Day, lastDayOfMonth, type Month } from "../contracts/common";
import { expandOccurrencesInMonth } from "../planning/occurrences";
import type { DbExecutor } from "./payee-service";

interface ScheduledOutflowProjection {
	scheduledOutflow: number;
	scheduledCount: number;
	outflowsByDate: Map<Day, number>;
}

export function firstUnfundedScheduledDate(
	projection: ScheduledOutflowProjection,
	available: number,
): Day | undefined {
	if (available >= projection.scheduledOutflow) return undefined;
	let remaining = Math.max(0, available);
	for (const day of [...projection.outflowsByDate.keys()].sort()) {
		remaining -= projection.outflowsByDate.get(day) ?? 0;
		if (remaining < 0) return day;
	}
	return undefined;
}

export function readScheduledOutflowProjections(
	db: DbExecutor,
	budgetId: string,
	month: Month,
	includeClosedAccounts: boolean,
) {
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
				lte(scheduledTransaction.nextDate, lastDayOfMonth(month)),
			),
		)
		.all();
	const occurrences = new Map<
		string,
		{ dates: Day[]; categories: Set<string> }
	>();
	const plans = new Map<string, ScheduledOutflowProjection>();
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
		const amount = sourceOnBudget ? line.amount : -line.amount;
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
		const plan = plans.get(line.categoryId) ?? {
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
		if (!occurrence.categories.has(line.categoryId)) {
			plan.scheduledCount += occurrence.dates.length;
			occurrence.categories.add(line.categoryId);
		}
		plans.set(line.categoryId, plan);
	}
	return plans;
}

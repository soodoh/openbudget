import { and, eq, inArray, isNotNull, notExists, sql } from "drizzle-orm";
import {
	financialAccount,
	goal,
	transaction,
	transactionSplit,
} from "@/db/schema";
import { goalModeRefusal, type Minor } from "@/lib/contracts/common";
import {
	type GoalLink,
	type GoalLinkFields,
	goalLinkAmountRefusal,
	goalLinkGoalRefusal,
	goalLinkOf,
} from "@/lib/contracts/goals";
import { requireModeAllows } from "./budget-mode-guard";
import { type DbExecutor, ServiceError } from "./payee-service";

/** Goal link columns for `link`; both null when there is none. */
export function goalLinkColumns(link: GoalLink | null) {
	return {
		goalId: link?.goalId ?? null,
		goalLinkKind: link?.goalLinkKind ?? null,
	};
}

/**
 * The link a row has after a write: what `draft` asks for, or `current` when it
 * names neither field. 422 unless `goalId` and `goalLinkKind` come together.
 */
export function resolveGoalLink(
	draft: GoalLinkFields,
	current?: GoalLinkFields,
): GoalLink | null {
	const { goalId, goalLinkKind } = draft;
	if (goalId === undefined && goalLinkKind === undefined) {
		return current ? goalLinkOf(current) : null;
	}
	if (goalId === null && goalLinkKind === null) return null;
	const link = goalLinkOf(draft);
	if (!link) {
		throw new ServiceError(
			422,
			"Provide goalId and goalLinkKind together, or set both to null",
		);
	}
	return link;
}

/**
 * The link a new line takes from the linked transaction being split, or null
 * for a line that can't hold it (an inflow can't be **Spend from Goal**).
 * Every path that splits a transaction uses it, so the purchase stays linked.
 */
export function carriedGoalLink(
	parentLink: GoalLink | null,
	amount: Minor,
): GoalLink | null {
	return parentLink &&
		goalLinkAmountRefusal(parentLink.goalLinkKind, amount) === null
		? parentLink
		: null;
}

/** 422s on a Zero-Based Mode Budget, which has no Goals to link (ADR-0005). */
export function requireGoalLinkMode(db: DbExecutor, budgetId: string): void {
	requireModeAllows(db, budgetId, goalModeRefusal, {
		createError: (message, status) => new ServiceError(status, message),
	});
}

/**
 * Checks the links that lines (unsplit transactions or split lines) will have.
 * A line that keeps its `current` link may keep it on a Goal archived since.
 */
export function requireGoalLinks(
	db: DbExecutor,
	budgetId: string,
	lines: readonly {
		amount: Minor;
		link: GoalLink | null;
		current?: GoalLinkFields;
	}[],
): void {
	const linked = lines.flatMap(({ link, ...line }) =>
		link ? [{ ...line, link }] : [],
	);
	if (linked.length === 0) return;
	requireGoalLinkMode(db, budgetId);
	const goals = new Map(
		db
			.select({ id: goal.id, kind: goal.kind, isArchived: goal.isArchived })
			.from(goal)
			.where(
				and(
					eq(goal.budgetId, budgetId),
					inArray(goal.id, [...new Set(linked.map(({ link }) => link.goalId))]),
				),
			)
			.all()
			.map((row) => [row.id, row]),
	);
	for (const { amount, link, current } of linked) {
		const target = goals.get(link.goalId);
		if (!target) throw new ServiceError(404, "Goal not found");
		const kept =
			current?.goalId === link.goalId &&
			current.goalLinkKind === link.goalLinkKind;
		const refusal =
			target.isArchived && !kept
				? "Archived Goals can't be linked to transactions"
				: (goalLinkGoalRefusal(link.goalLinkKind, target.kind) ??
					goalLinkAmountRefusal(link.goalLinkKind, amount));
		if (refusal) throw new ServiceError(422, refusal);
	}
}

/** `link`, or null when its Goal is archived and takes no new links. */
export function linkUnlessArchived(
	db: DbExecutor,
	fields: GoalLinkFields,
): GoalLink | null {
	const link = goalLinkOf(fields);
	if (!link) return null;
	const target = db
		.select({ isArchived: goal.isArchived })
		.from(goal)
		.where(eq(goal.id, link.goalId))
		.get();
	return target && !target.isArchived ? link : null;
}

/**
 * After a Transaction Rule splits a linked transaction, moves its link to the
 * new lines that can hold it, so a **Spend from Goal** purchase stays one.
 */
export function moveGoalLinkToSplitLines(
	db: DbExecutor,
	transactionId: string,
): void {
	const row = db
		.select({
			goalId: transaction.goalId,
			goalLinkKind: transaction.goalLinkKind,
		})
		.from(transaction)
		.where(eq(transaction.id, transactionId))
		.get();
	const link = row && goalLinkOf(row);
	if (!link) return;
	const lineIds = db
		.select({ id: transactionSplit.id, amount: transactionSplit.amount })
		.from(transactionSplit)
		.where(eq(transactionSplit.transactionId, transactionId))
		.all()
		.filter(({ amount }) => carriedGoalLink(link, amount) !== null)
		.map(({ id }) => id);
	db.update(transactionSplit)
		.set(goalLinkColumns(link))
		.where(inArray(transactionSplit.id, lineIds))
		.run();
	db.update(transaction)
		.set(goalLinkColumns(null))
		.where(eq(transaction.id, transactionId))
		.run();
}

/** Unlinks every transaction and split line from a Goal about to be deleted. */
export function clearGoalLinks(db: DbExecutor, goalId: string): void {
	const cleared = goalLinkColumns(null);
	db.update(transaction)
		.set(cleared)
		.where(eq(transaction.goalId, goalId))
		.run();
	db.update(transactionSplit)
		.set(cleared)
		.where(eq(transactionSplit.goalId, goalId))
		.run();
}

export interface GoalLinkTotals {
	contributionsLinked: Minor;
	spendFromGoal: Minor;
}

/**
 * What is linked to each of the Budget's Goals, over all time and every
 * account: unsplit transactions plus split lines. Hidden rows count, because
 * hiding a row takes it out of the budget, not out of the Goal's money.
 */
export function loadGoalLinkTotals(
	db: DbExecutor,
	budgetId: string,
): Map<string, GoalLinkTotals> {
	const unsplit = db
		.select({
			goalId: transaction.goalId,
			goalLinkKind: transaction.goalLinkKind,
			total: sql<number>`sum(abs(${transaction.amount}))`,
		})
		.from(transaction)
		.innerJoin(financialAccount, eq(financialAccount.id, transaction.accountId))
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				isNotNull(transaction.goalId),
				notExists(
					db
						.select({ id: transactionSplit.id })
						.from(transactionSplit)
						.where(eq(transactionSplit.transactionId, transaction.id)),
				),
			),
		)
		.groupBy(transaction.goalId, transaction.goalLinkKind)
		.all();
	const splitLines = db
		.select({
			goalId: transactionSplit.goalId,
			goalLinkKind: transactionSplit.goalLinkKind,
			total: sql<number>`sum(abs(${transactionSplit.amount}))`,
		})
		.from(transactionSplit)
		.innerJoin(transaction, eq(transaction.id, transactionSplit.transactionId))
		.innerJoin(financialAccount, eq(financialAccount.id, transaction.accountId))
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				isNotNull(transactionSplit.goalId),
			),
		)
		.groupBy(transactionSplit.goalId, transactionSplit.goalLinkKind)
		.all();

	const totals = new Map<string, GoalLinkTotals>();
	for (const { total, ...fields } of [...unsplit, ...splitLines]) {
		const link = goalLinkOf(fields);
		if (!link) continue;
		const sums = totals.get(link.goalId) ?? {
			contributionsLinked: 0,
			spendFromGoal: 0,
		};
		if (link.goalLinkKind === "spend_from_goal") sums.spendFromGoal += total;
		else sums.contributionsLinked += total;
		totals.set(link.goalId, sums);
	}
	return totals;
}

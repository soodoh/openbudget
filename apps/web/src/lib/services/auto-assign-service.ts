import {
	and,
	eq,
	inArray,
	isNotNull,
	isNull,
	lte,
	ne,
	notExists,
	or,
	sql,
} from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "../../db/schema";
import {
	category,
	categoryGroup,
	financialAccount,
	monthlyBudget,
	transaction,
	transactionSplit,
} from "../../db/schema";
import type {
	AssignmentChange,
	GridCategory,
	GridGroup,
} from "../contracts/budget";
import {
	addMonths,
	type Day,
	isValidMinor,
	isValidMonth,
	lastDayOfMonth,
	type Month,
} from "../contracts/common";
import type {
	AutoAssignApplyInput,
	AutoAssignPreview,
	AutoAssignStrategy,
} from "../contracts/planning";
import { generateId } from "../id";
import { BudgetGridService } from "./budget-grid-service";
import { requireZeroBasedMode } from "./budget-mode-guard";

import { linksToTrackingAccount } from "./ledger-line-items";
import { startBudgetMoveBatch } from "./recent-moves-service";

const AUTO_ASSIGN_MODE_ERROR =
	"Auto-Assign is only available in Zero-Based Mode";

type Db = BunSQLiteDatabase<typeof schema>;
type SnapshotCategory = Pick<
	GridCategory,
	"id" | "name" | "sortOrder" | "isHidden" | "assigned" | "available"
> & {
	plan: Pick<GridCategory["plan"], "needed"> &
		Partial<
			Pick<
				GridCategory["plan"],
				| "cardPayment"
				| "scheduledOutflow"
				| "target"
				| "targetProgress"
				| "targetSnoozed"
			>
		>;
};

export interface AutoAssignGridSnapshot {
	readyToAssign: number;
	scheduledDueDates?: ReadonlyMap<string, Day>;
	groups: (Pick<GridGroup, "sortOrder" | "isHidden"> & {
		categories: SnapshotCategory[];
	})[];
}

type MonthTotals = { assigned: number; activity: number; outflow: number };
const emptyTotals: Readonly<MonthTotals> = {
	assigned: 0,
	activity: 0,
	outflow: 0,
};
const strategies: AutoAssignStrategy[] = [
	"underfunded",
	"reduce_overfunding",
	"assigned_last_month",
	"spent_last_month",
	"average_assigned",
	"average_spent",
	"reset_assigned",
	"reset_available",
];

export class AutoAssignService {
	constructor(
		private db: Db,
		private gridReader?: (
			budgetId: string,
			month: Month,
			projectedAssignments?: ReadonlyMap<string, number>,
		) => AutoAssignGridSnapshot,
	) {}

	preview(
		budgetId: string,
		month: Month,
		strategy: AutoAssignStrategy,
		categoryIds?: string[],
	): AutoAssignPreview {
		if (
			!isValidMonth(month) ||
			!strategies.includes(strategy) ||
			(categoryIds !== undefined &&
				(!Array.isArray(categoryIds) ||
					categoryIds.some((id) => typeof id !== "string")))
		) {
			throw Response.json(
				{ error: "Invalid auto-assign preview" },
				{ status: 400 },
			);
		}
		requireZeroBasedMode(this.db, budgetId, {
			message: AUTO_ASSIGN_MODE_ERROR,
		});
		const selected =
			categoryIds === undefined ? undefined : new Set(categoryIds);
		if (selected) verifyCategories(this.db, budgetId, selected);

		const readSnapshot = (projectedAssignments?: ReadonlyMap<string, number>) =>
			this.gridReader?.(budgetId, month, projectedAssignments) ??
			readGridSnapshot(this.db, budgetId, month, projectedAssignments);
		const snapshot = readSnapshot();
		const categories = [...snapshot.groups]
			.sort((a, b) => a.sortOrder - b.sortOrder)
			.flatMap((group) =>
				group.categories
					.filter((cat) =>
						selected
							? selected.has(cat.id)
							: strategy !== "underfunded" ||
								(!group.isHidden && !cat.isHidden),
					)
					.sort((a, b) => a.sortOrder - b.sortOrder),
			);
		if (strategy === "underfunded") {
			return {
				month,
				strategy,
				...previewUnderfunded(
					categories,
					snapshot.scheduledDueDates,
					lastDayOfMonth(month),
					selected
						? Number.POSITIVE_INFINITY
						: Math.max(0, snapshot.readyToAssign),
					readSnapshot,
				),
			};
		}
		const previousMonth =
			month === "0001-01" ? undefined : addMonths(month, -1);
		const needsHistory =
			strategy === "assigned_last_month" ||
			strategy === "spent_last_month" ||
			strategy === "average_assigned" ||
			strategy === "average_spent";
		const history =
			needsHistory && previousMonth
				? readMonthTotals(this.db, budgetId, previousMonth)
				: undefined;
		const lastMonth = previousMonth ? history?.get(previousMonth) : undefined;
		const activeMonths =
			history &&
			(strategy === "average_assigned" || strategy === "average_spent")
				? [...history.entries()]
						.sort(([a], [b]) => b.localeCompare(a))
						.slice(0, 12)
						.map(([, row]) => row)
				: [];
		const items: AutoAssignPreview["items"] = [];
		let totalChange = 0;
		for (const cat of categories) {
			const before = cat.assigned;
			let after: number;
			switch (strategy) {
				case "reduce_overfunding":
					after = reducedAssigned(cat);
					break;
				case "assigned_last_month":
					after = lastMonth?.get(cat.id)?.assigned ?? 0;
					break;
				case "spent_last_month":
					after = Math.max(0, -(lastMonth?.get(cat.id)?.activity ?? 0));
					break;
				case "average_assigned":
				case "average_spent": {
					const field =
						strategy === "average_assigned" ? "assigned" : "outflow";
					const total = activeMonths.reduce(
						(sum, row) => sum + (row.get(cat.id)?.[field] ?? 0),
						0,
					);
					after = activeMonths.length
						? Math.round(total / activeMonths.length)
						: 0;
					break;
				}
				case "reset_assigned":
					after = 0;
					break;
				case "reset_available":
					after = before - cat.available;
					break;
			}
			if (before === after) continue;
			items.push({ categoryId: cat.id, categoryName: cat.name, before, after });
			totalChange += after - before;
		}
		return { month, strategy, items, totalChange };
	}

	apply(
		budgetId: string,
		month: Month,
		changes: AssignmentChange[],
		actorUserId: string,
		strategy?: AutoAssignApplyInput["strategy"],
	): void {
		if (
			!isValidMonth(month) ||
			(strategy !== undefined && strategy !== "reduce_overfunding") ||
			!Array.isArray(changes) ||
			changes.some(
				(change) =>
					typeof change?.categoryId !== "string" ||
					!isValidMinor(change.before) ||
					!isValidMinor(change.after),
			)
		) {
			throw Response.json(
				{ error: "Invalid assignment changes" },
				{ status: 400 },
			);
		}
		this.db.transaction(
			(tx) => {
				const batch = startBudgetMoveBatch(
					tx,
					budgetId,
					month,
					"auto_assign",
					actorUserId,
				);
				requireZeroBasedMode(tx, budgetId, {
					message: AUTO_ASSIGN_MODE_ERROR,
				});
				const ids = new Set(changes.map((change) => change.categoryId));
				if (ids.size !== changes.length)
					throw Response.json({ error: "Duplicate category" }, { status: 400 });
				verifyCategories(tx, budgetId, ids);
				if (strategy === "reduce_overfunding" && changes.length) {
					const current = new AutoAssignService(tx).preview(
						budgetId,
						month,
						strategy,
						[...ids],
					);
					const items = new Map(
						current.items.map((item) => [item.categoryId, item]),
					);
					if (
						changes.some(({ categoryId, before, after }) => {
							const item = items.get(categoryId);
							return item?.before !== before || item.after !== after;
						})
					) {
						throw Response.json(
							{ error: "Overfunding changed; preview again" },
							{ status: 409 },
						);
					}
				}
				for (const { categoryId, before, after } of changes) {
					const current = tx
						.select({ assigned: monthlyBudget.assigned })
						.from(monthlyBudget)
						.where(
							and(
								eq(monthlyBudget.categoryId, categoryId),
								eq(monthlyBudget.month, month),
							),
						)
						.get();
					if ((current?.assigned ?? 0) !== before)
						throw Response.json(
							{ error: "Assigned amount changed" },
							{ status: 409 },
						);
					tx.insert(monthlyBudget)
						.values({ id: generateId(), categoryId, month, assigned: after })
						.onConflictDoUpdate({
							target: [monthlyBudget.categoryId, monthlyBudget.month],
							set: { assigned: after },
						})
						.run();
					batch.recordAssignment(categoryId, before, after);
				}
			},
			{ behavior: "immediate" },
		);
	}
}

function reducedAssigned({
	assigned,
	available,
	plan,
}: SnapshotCategory): number {
	const progress = plan.target ? plan.targetProgress : null;
	if (!progress) return assigned;
	return (
		assigned -
		Math.max(
			0,
			Math.min(assigned, available, progress.funded - progress.baseline),
		)
	);
}

function readGridSnapshot(
	db: Db,
	budgetId: string,
	month: Month,
	projectedAssignments?: ReadonlyMap<string, number>,
): AutoAssignGridSnapshot {
	const { grid, scheduledDueDates } = new BudgetGridService(
		db,
	).getGridPlanningData(budgetId, month, projectedAssignments);
	return { ...grid, scheduledDueDates };
}

type FundingPriority =
	| { tier: 1 | 3 | 5; dueDate?: never }
	| { tier: 2 | 4; dueDate: Day };

function fundingPriority(
	{ available, plan }: SnapshotCategory,
	monthEnd: Day,
	scheduledDueDate?: Day,
): FundingPriority {
	if (available < 0) return { tier: 1 };
	if (plan.cardPayment) return { tier: 5 };
	const targetDueDate =
		!plan.targetSnoozed &&
		plan.targetProgress &&
		plan.targetProgress.shortfall > 0
			? plan.targetProgress.dueDate
			: null;
	const isWeeklyOrMonthly =
		plan.target?.cadence === "weekly" || plan.target?.cadence === "monthly";
	const specificDueDate =
		targetDueDate && (isWeeklyOrMonthly || targetDueDate < monthEnd)
			? targetDueDate
			: null;
	if (
		scheduledDueDate &&
		(!specificDueDate || scheduledDueDate < specificDueDate)
	)
		return { tier: 2, dueDate: scheduledDueDate };
	if (specificDueDate) return { tier: 2, dueDate: specificDueDate };
	if (targetDueDate && targetDueDate > monthEnd)
		return { tier: 4, dueDate: targetDueDate };
	return { tier: 3 };
}

function previewUnderfunded(
	categories: SnapshotCategory[],
	scheduledDueDates: ReadonlyMap<string, Day> | undefined,
	monthEnd: Day,
	remaining: number,
	readSnapshot: (
		assignments: ReadonlyMap<string, number>,
	) => AutoAssignGridSnapshot,
): Pick<AutoAssignPreview, "items" | "totalChange"> {
	const ranked = categories.map((cat) => ({
		cat,
		priority: fundingPriority(cat, monthEnd, scheduledDueDates?.get(cat.id)),
	}));
	// Stable sort preserves the grid's Category Group and Category order for ties.
	ranked.sort(
		({ priority: a }, { priority: b }) =>
			a.tier - b.tier ||
			(a.dueDate && b.dueDate ? a.dueDate.localeCompare(b.dueDate) : 0),
	);
	const items = new Map<string, AutoAssignPreview["items"][number]>();
	let totalChange = 0;
	function fund(cat: SnapshotCategory, needed: number) {
		const change = Math.min(needed, remaining);
		if (change <= 0) return;
		const item = items.get(cat.id);
		if (item) item.after += change;
		else
			items.set(cat.id, {
				categoryId: cat.id,
				categoryName: cat.name,
				before: cat.assigned,
				after: cat.assigned + change,
			});
		totalChange += change;
		remaining -= change;
	}

	// Funding spending Categories can increase Payment Available and clear credit underfunding.
	let projectedAt = 0;
	let projectedCards = new Map<string, SnapshotCategory>();
	function projectedCard(cat: SnapshotCategory): SnapshotCategory {
		if (projectedAt !== totalChange) {
			projectedCards = new Map();
			const assignments = new Map(
				[...items].map(([id, item]) => [id, item.after]),
			);
			for (const group of readSnapshot(assignments).groups)
				for (const payment of group.categories)
					if (payment.plan.cardPayment) projectedCards.set(payment.id, payment);
			projectedAt = totalChange;
		}
		return projectedCards.get(cat.id) ?? cat;
	}

	for (const { cat, priority } of ranked) {
		if (remaining <= 0 || priority.tier === 5) break;
		if (cat.plan.cardPayment) {
			fund(cat, -projectedCard(cat).available);
		} else {
			// An assignment can cover an overspend, a Target, and a schedule at the same time.
			fund(
				cat,
				Math.max(
					cat.plan.needed,
					(cat.plan.scheduledOutflow ?? 0) - cat.available,
				),
			);
		}
	}
	if (remaining > 0) {
		const cardNeeds = categories
			.filter((cat) => cat.plan.cardPayment && cat.plan.needed > 0)
			.map((cat) => ({ cat, needed: projectedCard(cat).plan.needed }));
		for (const { cat, needed } of cardNeeds) fund(cat, needed);
	}

	return { items: [...items.values()], totalChange };
}

function verifyCategories(
	db: Db,
	budgetId: string,
	ids: ReadonlySet<string>,
): void {
	if (!ids.size) return;
	const found = db
		.select({ id: category.id })
		.from(category)
		.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
		.where(
			and(eq(categoryGroup.budgetId, budgetId), inArray(category.id, [...ids])),
		)
		.all();
	if (found.length !== ids.size)
		throw Response.json({ error: "Category not found" }, { status: 404 });
}

function readMonthTotals(db: Db, budgetId: string, through: Month) {
	const months = new Map<Month, Map<string | null, MonthTotals>>();
	function totals(month: Month, categoryId: string | null): MonthTotals {
		let categories = months.get(month);
		if (!categories) {
			categories = new Map();
			months.set(month, categories);
		}
		let values = categories.get(categoryId);
		if (!values) {
			values = { ...emptyTotals };
			categories.set(categoryId, values);
		}
		return values;
	}

	const assignments = db
		.select({
			categoryId: monthlyBudget.categoryId,
			month: monthlyBudget.month,
			assigned: monthlyBudget.assigned,
		})
		.from(monthlyBudget)
		.innerJoin(category, eq(monthlyBudget.categoryId, category.id))
		.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
		.where(
			and(
				eq(categoryGroup.budgetId, budgetId),
				lte(monthlyBudget.month, through),
				ne(monthlyBudget.assigned, 0),
			),
		)
		.all();
	for (const row of assignments)
		totals(row.month, row.categoryId).assigned = row.assigned;

	const activityMonth = sql<Month>`substr(${transaction.date}, 1, 7)`;
	const accountScope = and(
		eq(financialAccount.budgetId, budgetId),
		eq(financialAccount.onBudget, true),
		lte(transaction.date, lastDayOfMonth(through)),
	);
	const direct = db
		.select({
			month: activityMonth,
			categoryId: transaction.categoryId,
			activity: sql<number>`sum(${transaction.amount})`,
			outflow: sql<number>`sum(case when ${transaction.amount} < 0 then -${transaction.amount} else 0 end)`,
		})
		.from(transaction)
		.innerJoin(financialAccount, eq(transaction.accountId, financialAccount.id))
		.where(
			and(
				accountScope,
				ne(transaction.amount, 0),
				or(
					isNotNull(transaction.categoryId),
					isNull(transaction.transferTransactionId),
				),
				notExists(
					db
						.select({ id: transactionSplit.id })
						.from(transactionSplit)
						.where(eq(transactionSplit.transactionId, transaction.id)),
				),
			),
		)
		.groupBy(activityMonth, transaction.categoryId)
		.all();
	const splits = db
		.select({
			month: activityMonth,
			categoryId: transactionSplit.categoryId,
			activity: sql<number>`sum(${transactionSplit.amount})`,
			outflow: sql<number>`sum(case when ${transactionSplit.amount} < 0 then -${transactionSplit.amount} else 0 end)`,
		})
		.from(transactionSplit)
		.innerJoin(transaction, eq(transactionSplit.transactionId, transaction.id))
		.innerJoin(financialAccount, eq(transaction.accountId, financialAccount.id))
		.where(
			and(
				accountScope,
				ne(transactionSplit.amount, 0),
				or(
					isNull(transactionSplit.transferTransactionId),
					and(
						isNotNull(transactionSplit.categoryId),
						linksToTrackingAccount(db, transactionSplit.transferTransactionId),
					),
				),
			),
		)
		.groupBy(activityMonth, transactionSplit.categoryId)
		.all();
	for (const row of [...direct, ...splits]) {
		const values = totals(row.month, row.categoryId);
		values.activity += row.activity;
		values.outflow += row.outflow;
	}
	return months;
}

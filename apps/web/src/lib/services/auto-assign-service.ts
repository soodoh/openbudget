import {
	and,
	asc,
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
	budget,
	category,
	categoryGroup,
	financialAccount,
	monthlyBudget,
	scheduledTransaction,
	target,
	transaction,
	transactionSplit,
} from "../../db/schema";
import type {
	AssignmentChange,
	GridCategory,
	GridGroup,
	TargetSpec,
} from "../contracts/budget";
import {
	addMonths,
	isValidMinor,
	isValidMonth,
	lastDayOfMonth,
	type Month,
	type ScheduleFrequency,
} from "../contracts/common";
import type {
	AutoAssignPreview,
	AutoAssignStrategy,
} from "../contracts/planning";
import { generateId } from "../id";
import { expandOccurrencesInMonth } from "../planning/occurrences";
import { computeCategoryPlan } from "../planning/target-progress";

type Db = BunSQLiteDatabase<typeof schema>;
type SnapshotCategory = Pick<
	GridCategory,
	"id" | "name" | "sortOrder" | "isHidden" | "assigned" | "available"
> & {
	plan: Pick<GridCategory["plan"], "needed">;
};

export interface AutoAssignGridSnapshot {
	readyToAssign: number;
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
		requireZeroBasedMode(this.db, budgetId);
		const selected =
			categoryIds === undefined ? undefined : new Set(categoryIds);
		if (selected) verifyCategories(this.db, budgetId, selected);

		const snapshot = this.gridReader
			? this.gridReader(budgetId, month)
			: readGrid(this.db, budgetId, month);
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
		let remaining = Math.max(0, snapshot.readyToAssign);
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
				case "underfunded": {
					const change = selected
						? cat.plan.needed
						: Math.min(cat.plan.needed, remaining);
					after = before + change;
					remaining -= change;
					break;
				}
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

	apply(budgetId: string, month: Month, changes: AssignmentChange[]): void {
		if (
			!isValidMonth(month) ||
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
				requireZeroBasedMode(tx, budgetId);
				const ids = new Set(changes.map((change) => change.categoryId));
				if (ids.size !== changes.length)
					throw Response.json({ error: "Duplicate category" }, { status: 400 });
				verifyCategories(tx, budgetId, ids);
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
				}
			},
			{ behavior: "immediate" },
		);
	}
}

function requireZeroBasedMode(db: Pick<Db, "select">, budgetId: string): void {
	const row = db
		.select({ mode: budget.mode })
		.from(budget)
		.where(eq(budget.id, budgetId))
		.get();
	if (!row) {
		throw Response.json({ error: "Budget not found" }, { status: 404 });
	}
	if (row.mode !== "zero_based") {
		throw Response.json(
			{ error: "Auto-Assign is only available in Zero-Based Mode" },
			{ status: 422 },
		);
	}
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
		.where(and(accountScope, ne(transactionSplit.amount, 0)))
		.groupBy(activityMonth, transactionSplit.categoryId)
		.all();
	for (const row of [...direct, ...splits]) {
		const values = totals(row.month, row.categoryId);
		values.activity += row.activity;
		values.outflow += row.outflow;
	}
	return months;
}

function readGrid(
	db: Db,
	budgetId: string,
	month: Month,
): AutoAssignGridSnapshot {
	const months = readMonthTotals(db, budgetId, month);
	const accumulated = new Map<string, number>();
	let readyToAssign = 0;
	for (const row of months.values()) {
		for (const [categoryId, { assigned, activity }] of row) {
			if (categoryId === null) readyToAssign += activity;
			else {
				readyToAssign -= assigned;
				accumulated.set(
					categoryId,
					(accumulated.get(categoryId) ?? 0) + assigned + activity,
				);
			}
		}
	}

	const schedules = db
		.select({ row: scheduledTransaction })
		.from(scheduledTransaction)
		.innerJoin(
			financialAccount,
			eq(scheduledTransaction.accountId, financialAccount.id),
		)
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				eq(financialAccount.onBudget, true),
				eq(financialAccount.closed, false),
				lte(scheduledTransaction.nextDate, lastDayOfMonth(month)),
			),
		)
		.all();
	const upcoming = new Map<string, { count: number; outflow: number }>();
	for (const { row } of schedules) {
		if (row.categoryId === null) continue;
		const count = expandOccurrencesInMonth(
			{ ...row, frequency: row.frequency as ScheduleFrequency },
			month,
		).length;
		const totals = upcoming.get(row.categoryId) ?? { count: 0, outflow: 0 };
		totals.count += count;
		totals.outflow += count * Math.max(0, -row.amount);
		upcoming.set(row.categoryId, totals);
	}

	const rows = db
		.select({ group: categoryGroup, cat: category, target })
		.from(categoryGroup)
		.innerJoin(category, eq(category.groupId, categoryGroup.id))
		.leftJoin(target, eq(target.categoryId, category.id))
		.where(eq(categoryGroup.budgetId, budgetId))
		.orderBy(asc(categoryGroup.sortOrder), asc(category.sortOrder))
		.all();
	const groups = new Map<string, AutoAssignGridSnapshot["groups"][number]>();
	for (const row of rows) {
		const { group, cat } = row;
		let snapshotGroup = groups.get(group.id);
		if (!snapshotGroup) {
			snapshotGroup = {
				sortOrder: group.sortOrder,
				isHidden: group.isHidden,
				categories: [],
			};
			groups.set(group.id, snapshotGroup);
		}
		const { assigned, activity } =
			months.get(month)?.get(cat.id) ?? emptyTotals;
		const available = accumulated.get(cat.id) ?? 0;
		const schedule = upcoming.get(cat.id);
		const plan = computeCategoryPlan({
			target: row.target as TargetSpec | null,
			month,
			assigned,
			available,
			activity,
			scheduledCount: schedule?.count ?? 0,
			scheduledOutflow: schedule?.outflow ?? 0,
		});
		snapshotGroup.categories.push({
			id: cat.id,
			name: cat.name,
			sortOrder: cat.sortOrder,
			isHidden: cat.isHidden,
			assigned,
			available,
			plan,
		});
	}
	return { readyToAssign, groups: [...groups.values()] };
}

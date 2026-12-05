import { and, asc, eq, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { alias } from "drizzle-orm/sqlite-core";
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
	AssignmentBatchInput,
	GridCategory,
	GridData,
	GridGroup,
	MonthSummary,
	MoveMoneyInput,
	ReadyToAssignBreakdown,
	TargetSpec,
} from "../contracts/budget";
import {
	isValidMinor,
	isValidMonth,
	lastDayOfMonth,
	type Month,
	monthRange,
	type ScheduleFrequency,
} from "../contracts/common";
import { generateId } from "../id";
import { expandOccurrencesInMonth } from "../planning/occurrences";
import { computeCategoryPlan } from "../planning/target-progress";
import { requireCategoryInBudget } from "./category-service";

export type { GridCategory, GridData, GridGroup } from "../contracts/budget";

type Db = BunSQLiteDatabase<typeof schema>;

export class BudgetGridError extends Error {
	constructor(
		message: string,
		readonly status: 400 | 404 | 409 | 422 = 400,
	) {
		super(message);
	}
}

function requireZeroBasedMode(db: Pick<Db, "select">, budgetId: string): void {
	const budgetRow = db
		.select({ mode: budget.mode })
		.from(budget)
		.where(eq(budget.id, budgetId))
		.get();
	if (!budgetRow) throw new BudgetGridError("Budget not found", 404);
	if (budgetRow.mode !== "zero_based") {
		throw new BudgetGridError(
			"Zero-Based planning mutations are not allowed in Forecast Mode",
			422,
		);
	}
}

export class AssignmentConflictError extends BudgetGridError {
	constructor(readonly categoryId: string) {
		super(`Assignment changed for category ${categoryId}`, 409);
	}
}

interface CategoryActivity {
	cash: number;
	netCreditByAccount: Map<string, number>;
	creditCharges: { accountId: string; amount: number }[];
}

interface MonthActivity {
	inflows: number;
	categories: Map<string, CategoryActivity>;
	cardPayments: Map<string, number>;
}

type CategoryBalance = Pick<
	GridCategory,
	"assigned" | "activity" | "available" | "cashOverspent" | "creditOverspent"
>;

function getOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V): V {
	const existing = map.get(key);
	if (existing !== undefined) return existing;
	const value = create();
	map.set(key, value);
	return value;
}

function addAmount<K>(map: Map<K, number>, key: K, amount: number): void {
	map.set(key, (map.get(key) ?? 0) + amount);
}

function newMonthActivity(): MonthActivity {
	return { inflows: 0, categories: new Map(), cardPayments: new Map() };
}

function readActivity(
	db: Db,
	budgetId: string,
	throughMonth: Month,
): Map<Month, MonthActivity> {
	const month = sql<string>`substr(${transaction.date}, 1, 7)`;
	// A left join produces either the split lines or a single unsplit row, never both.
	const categoryId = sql<
		string | null
	>`case when ${transactionSplit.id} is null then ${transaction.categoryId} else ${transactionSplit.categoryId} end`;
	const amount = sql<number>`case when ${transactionSplit.id} is null then ${transaction.amount} else ${transactionSplit.amount} end`;
	const cardId = sql<
		string | null
	>`case when ${financialAccount.type} = 'credit_card' then ${financialAccount.id} end`;
	// Preserve chronological order only for credit charges, which may compete for the same dollars.
	const chargeOrder = sql<
		string | null
	>`case when ${cardId} is not null and ${categoryId} is not null and ${amount} < 0 then ${transaction.date} || ':' || ${transaction.id} end`;
	const accountInBudget = and(
		eq(financialAccount.budgetId, budgetId),
		eq(financialAccount.onBudget, true),
	);
	const through = lte(transaction.date, lastDayOfMonth(throughMonth));
	const rows = db
		.select({
			month,
			categoryId,
			cardId,
			chargeOrder,
			total: sql<number>`sum(${amount})`,
		})
		.from(transaction)
		.innerJoin(financialAccount, eq(transaction.accountId, financialAccount.id))
		.leftJoin(
			transactionSplit,
			eq(transactionSplit.transactionId, transaction.id),
		)
		.where(
			and(
				accountInBudget,
				through,
				isNull(transaction.transferTransactionId),
				// Uncategorized card outflows don't spend cash or offset inflows.
				sql`not (${cardId} is not null and ${categoryId} is null and ${amount} < 0)`,
			),
		)
		.groupBy(month, categoryId, cardId, chargeOrder)
		.orderBy(asc(chargeOrder))
		.all();

	const activity = new Map<Month, MonthActivity>();
	for (const row of rows) {
		if (!isValidMonth(row.month)) continue;
		const monthActivity = getOrCreate(activity, row.month, newMonthActivity);
		if (row.categoryId === null) {
			monthActivity.inflows += row.total;
			continue;
		}
		const catActivity = getOrCreate(
			monthActivity.categories,
			row.categoryId,
			(): CategoryActivity => ({
				cash: 0,
				netCreditByAccount: new Map(),
				creditCharges: [],
			}),
		);
		if (row.cardId === null) catActivity.cash += row.total;
		else {
			addAmount(catActivity.netCreditByAccount, row.cardId, row.total);
			if (row.chargeOrder !== null)
				catActivity.creditCharges.push({
					accountId: row.cardId,
					amount: -row.total,
				});
		}
	}

	const transfer = alias(transaction, "paired_transfer");
	const transferAccount = alias(financialAccount, "paired_account");
	const payments = db
		.select({
			month,
			accountId: financialAccount.id,
			total: sql<number>`-sum(${transaction.amount})`,
		})
		.from(transaction)
		.innerJoin(financialAccount, eq(transaction.accountId, financialAccount.id))
		.innerJoin(transfer, eq(transaction.transferTransactionId, transfer.id))
		.innerJoin(transferAccount, eq(transfer.accountId, transferAccount.id))
		.where(
			and(
				accountInBudget,
				through,
				eq(financialAccount.type, "credit_card"),
				eq(transferAccount.budgetId, budgetId),
				eq(transferAccount.onBudget, true),
				sql`${transferAccount.type} in ('checking', 'savings', 'cash')`,
			),
		)
		.groupBy(month, financialAccount.id)
		.all();
	for (const payment of payments) {
		if (isValidMonth(payment.month)) {
			getOrCreate(activity, payment.month, newMonthActivity).cardPayments.set(
				payment.accountId,
				payment.total,
			);
		}
	}
	return activity;
}

function readScheduledPlans(db: Db, budgetId: string, month: Month) {
	const schedules = db
		.select({ schedule: scheduledTransaction })
		.from(scheduledTransaction)
		.innerJoin(
			financialAccount,
			eq(financialAccount.id, scheduledTransaction.accountId),
		)
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				eq(financialAccount.onBudget, true),
				isNotNull(scheduledTransaction.categoryId),
				lt(scheduledTransaction.amount, 0),
				lte(scheduledTransaction.nextDate, lastDayOfMonth(month)),
			),
		)
		.all();
	const plans = new Map<
		string,
		{ scheduledOutflow: number; scheduledCount: number }
	>();
	for (const { schedule } of schedules) {
		if (schedule.categoryId === null) continue;
		const count = expandOccurrencesInMonth(
			{ ...schedule, frequency: schedule.frequency as ScheduleFrequency },
			month,
		).length;
		if (count === 0) continue;
		const plan = getOrCreate(plans, schedule.categoryId, () => ({
			scheduledOutflow: 0,
			scheduledCount: 0,
		}));
		plan.scheduledOutflow += -schedule.amount * count;
		plan.scheduledCount += count;
	}
	return plans;
}

function regularCategoryBalance(
	assigned: number,
	carryover: number,
	activity: CategoryActivity | undefined,
	historicalFunding: Map<string, number>,
	paymentActivity: Map<string, number>,
): CategoryBalance {
	let available = carryover + assigned + (activity?.cash ?? 0);
	let totalActivity = activity?.cash ?? 0;
	const remainingCharges = new Map<string, number>();
	for (const [accountId, net] of activity?.netCreditByAccount ?? []) {
		totalActivity += net;
		if (net < 0) remainingCharges.set(accountId, -net);
		else if (net > 0) {
			// A net refund restores only dollars previously set aside. The rest reduces card debt.
			const reversed = Math.min(net, historicalFunding.get(accountId) ?? 0);
			available += reversed;
			addAmount(historicalFunding, accountId, -reversed);
			addAmount(paymentActivity, accountId, -reversed);
		}
	}

	const cashOverspent = Math.max(0, -available);
	let creditOverspent = 0;
	for (const charge of activity?.creditCharges ?? []) {
		const remaining = remainingCharges.get(charge.accountId) ?? 0;
		const amount = Math.min(remaining, charge.amount);
		const funded = Math.min(Math.max(0, available), amount);
		creditOverspent += amount - funded;
		available -= amount;
		remainingCharges.set(charge.accountId, remaining - amount);
		addAmount(historicalFunding, charge.accountId, funded);
		addAmount(paymentActivity, charge.accountId, funded);
	}
	return {
		assigned,
		activity: totalActivity,
		available,
		cashOverspent,
		creditOverspent,
	};
}

function readAssigned(
	db: Pick<Db, "select">,
	categoryId: string,
	month: Month,
): number {
	return (
		db
			.select({ assigned: monthlyBudget.assigned })
			.from(monthlyBudget)
			.where(
				and(
					eq(monthlyBudget.categoryId, categoryId),
					eq(monthlyBudget.month, month),
				),
			)
			.get()?.assigned ?? 0
	);
}

function writeAssigned(
	db: Pick<Db, "insert">,
	categoryId: string,
	month: Month,
	assigned: number,
): void {
	if (!isValidMinor(assigned))
		throw new BudgetGridError("Assignment must be a safe integer amount");
	db.insert(monthlyBudget)
		.values({ id: generateId(), categoryId, month, assigned })
		.onConflictDoUpdate({
			target: [monthlyBudget.categoryId, monthlyBudget.month],
			set: { assigned },
		})
		.run();
}

export class BudgetGridService {
	constructor(private db: Db) {}

	getGridData(budgetId: string, month: Month): GridData {
		if (!isValidMonth(month)) throw new BudgetGridError("Invalid budget month");
		const budgetRow = this.db
			.select({ currency: budget.currency })
			.from(budget)
			.where(eq(budget.id, budgetId))
			.get();
		if (!budgetRow) throw new BudgetGridError("Budget not found", 404);
		const groupRows = this.db
			.select()
			.from(categoryGroup)
			.where(eq(categoryGroup.budgetId, budgetId))
			.orderBy(asc(categoryGroup.sortOrder), asc(categoryGroup.id))
			.all();
		const categoryRows = this.db
			.select({ category, target })
			.from(category)
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.leftJoin(target, eq(target.categoryId, category.id))
			.where(eq(categoryGroup.budgetId, budgetId))
			.orderBy(asc(category.sortOrder), asc(category.id))
			.all();
		const assignmentRows = this.db
			.select({
				month: monthlyBudget.month,
				categoryId: monthlyBudget.categoryId,
				amount: monthlyBudget.assigned,
			})
			.from(monthlyBudget)
			.innerJoin(category, eq(monthlyBudget.categoryId, category.id))
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.where(eq(categoryGroup.budgetId, budgetId))
			.all();

		let firstMonth = month;
		let lastMonth = month;
		const assignmentsByMonth = new Map<Month, Map<string, number>>();
		for (const row of assignmentRows) {
			if (row.amount === 0) continue;
			if (!isValidMonth(row.month)) continue;
			if (row.month < firstMonth) firstMonth = row.month;
			if (row.month > lastMonth) lastMonth = row.month;
			getOrCreate(assignmentsByMonth, row.month, () => new Map()).set(
				row.categoryId,
				row.amount,
			);
		}
		const activityByMonth = readActivity(this.db, budgetId, lastMonth);
		for (const activeMonth of activityByMonth.keys()) {
			if (activeMonth < firstMonth) firstMonth = activeMonth;
		}

		const carryover = new Map<string, number>();
		const historicalFunding = new Map<string, Map<string, number>>();
		const requestedBalances = new Map<string, CategoryBalance>();
		const readyToAssignBreakdown: ReadyToAssignBreakdown = {
			inflows: 0,
			leftoverFromPriorMonth: 0,
			assignedThisMonth: 0,
			assignedInFuture: 0,
			priorCashOverspent: 0,
			stealingFromFuture: 0,
		};
		let priorCashOverspent = 0;
		let unassigned = 0;
		let requestedUnassigned = 0;
		let minimumUnassigned = 0;
		let leftoverFromLastMonth = 0;
		for (const currentMonth of monthRange(firstMonth, lastMonth)) {
			const monthlyActivity =
				activityByMonth.get(currentMonth) ?? newMonthActivity();
			const monthlyAssignments = assignmentsByMonth.get(currentMonth);
			let assignedThisMonth = 0;
			for (const assigned of monthlyAssignments?.values() ?? [])
				assignedThisMonth += assigned;
			const leftoverFromPriorMonth = unassigned;
			unassigned +=
				monthlyActivity.inflows - assignedThisMonth - priorCashOverspent;
			if (currentMonth === month) {
				Object.assign(readyToAssignBreakdown, {
					inflows: monthlyActivity.inflows,
					leftoverFromPriorMonth,
					assignedThisMonth,
					priorCashOverspent,
				});
				minimumUnassigned = requestedUnassigned = unassigned;
				for (const value of carryover.values()) leftoverFromLastMonth += value;
			} else if (currentMonth > month)
				minimumUnassigned = Math.min(minimumUnassigned, unassigned);

			priorCashOverspent = 0;
			const paymentActivity = new Map(monthlyActivity.cardPayments);
			for (const { category: cat } of categoryRows) {
				if (cat.linkedAccountId !== null) continue;
				const balance = regularCategoryBalance(
					monthlyAssignments?.get(cat.id) ?? 0,
					carryover.get(cat.id) ?? 0,
					monthlyActivity.categories.get(cat.id),
					getOrCreate(historicalFunding, cat.id, () => new Map()),
					paymentActivity,
				);
				priorCashOverspent += balance.cashOverspent;
				carryover.set(cat.id, Math.max(0, balance.available));
				if (currentMonth === month) requestedBalances.set(cat.id, balance);
			}
			for (const { category: cat } of categoryRows) {
				if (cat.linkedAccountId === null) continue;
				const assigned = monthlyAssignments?.get(cat.id) ?? 0;
				const direct = monthlyActivity.categories.get(cat.id);
				let activity =
					(paymentActivity.get(cat.linkedAccountId) ?? 0) + (direct?.cash ?? 0);
				for (const net of direct?.netCreditByAccount.values() ?? [])
					activity += net;
				const available = (carryover.get(cat.id) ?? 0) + assigned + activity;
				carryover.set(cat.id, available);
				if (currentMonth === month)
					requestedBalances.set(cat.id, {
						assigned,
						activity,
						available,
						cashOverspent: 0,
						creditOverspent: 0,
					});
			}
		}

		// The lowest unassigned cash through the assignment horizon limits what can be assigned now.
		// Reserve current cash first, then report any additional deficit as stealing from the future.
		const futureDraw = requestedUnassigned - minimumUnassigned;
		readyToAssignBreakdown.assignedInFuture = Math.min(
			Math.max(0, requestedUnassigned),
			futureDraw,
		);
		readyToAssignBreakdown.stealingFromFuture =
			futureDraw - readyToAssignBreakdown.assignedInFuture;

		const summary: MonthSummary = {
			leftoverFromLastMonth,
			totalAssigned: 0,
			totalActivity: 0,
			totalAvailable: 0,
			totalUnderfunded: 0,
		};
		const groups: GridGroup[] = groupRows.map(
			({ id, name, sortOrder, isHidden }) => ({
				id,
				name,
				sortOrder,
				isHidden,
				categories: [],
				assigned: 0,
				activity: 0,
				available: 0,
			}),
		);
		const groupsById = new Map(groups.map((group) => [group.id, group]));
		const schedules = readScheduledPlans(this.db, budgetId, month);
		for (const { category: cat, target: goal } of categoryRows) {
			// biome-ignore lint/style/noNonNullAssertion: every category is simulated in the requested month
			const balance = requestedBalances.get(cat.id)!;
			// biome-ignore lint/style/noNonNullAssertion: all category groups belong to the same budget
			const group = groupsById.get(cat.groupId)!;
			const plan = computeCategoryPlan({
				...balance,
				month,
				target: goal
					? {
							type: goal.type as TargetSpec["type"],
							amount: goal.amount,
							targetDate: goal.targetDate,
							monthlyContribution: goal.monthlyContribution,
						}
					: null,
				...(schedules.get(cat.id) ?? {
					scheduledOutflow: 0,
					scheduledCount: 0,
				}),
			});
			const { id, name, sortOrder, isHidden, notes, linkedAccountId } = cat;
			group.categories.push({
				id,
				name,
				sortOrder,
				isHidden,
				notes,
				linkedAccountId,
				...balance,
				plan,
			});
			group.assigned += balance.assigned;
			group.activity += balance.activity;
			group.available += balance.available;
			summary.totalAssigned += balance.assigned;
			summary.totalActivity += balance.activity;
			summary.totalAvailable += balance.available;
			summary.totalUnderfunded += plan.needed;
		}
		return {
			readyToAssign: minimumUnassigned,
			readyToAssignBreakdown,
			summary,
			currency: budgetRow.currency,
			month,
			groups,
		};
	}

	assignMoney(
		budgetId: string,
		categoryId: string,
		month: Month,
		amount: number,
	): void {
		if (!isValidMonth(month)) throw new BudgetGridError("Invalid budget month");
		this.db.transaction((tx) => {
			requireZeroBasedMode(tx, budgetId);
			requireCategoryInBudget(tx, budgetId, categoryId);
			writeAssigned(tx, categoryId, month, amount);
		});
	}

	applyAssignmentBatch(
		budgetId: string,
		{ month, changes }: AssignmentBatchInput,
	): void {
		if (!isValidMonth(month) || !Array.isArray(changes))
			throw new BudgetGridError("Invalid assignment batch");
		const seen = new Set<string>();
		this.db.transaction((tx) => {
			requireZeroBasedMode(tx, budgetId);
			for (const { categoryId, before, after } of changes) {
				if (
					!isValidMinor(before) ||
					!isValidMinor(after) ||
					seen.has(categoryId)
				) {
					throw new BudgetGridError("Invalid or duplicate assignment change");
				}
				seen.add(categoryId);
				requireCategoryInBudget(tx, budgetId, categoryId);
				if (readAssigned(tx, categoryId, month) !== before)
					throw new AssignmentConflictError(categoryId);
				writeAssigned(tx, categoryId, month, after);
			}
		});
	}

	moveMoney(
		budgetId: string,
		{ fromCategoryId, toCategoryId, month, amount }: MoveMoneyInput,
	): void {
		if (
			!isValidMonth(month) ||
			!isValidMinor(amount) ||
			amount <= 0 ||
			fromCategoryId === toCategoryId
		) {
			throw new BudgetGridError(
				"Move requires a valid month, distinct endpoints, and a positive amount",
			);
		}
		this.db.transaction((tx) => {
			requireZeroBasedMode(tx, budgetId);
			if (fromCategoryId !== null) {
				requireCategoryInBudget(tx, budgetId, fromCategoryId);
				writeAssigned(
					tx,
					fromCategoryId,
					month,
					readAssigned(tx, fromCategoryId, month) - amount,
				);
			}
			if (toCategoryId !== null) {
				requireCategoryInBudget(tx, budgetId, toCategoryId);
				writeAssigned(
					tx,
					toCategoryId,
					month,
					readAssigned(tx, toCategoryId, month) + amount,
				);
			}
		});
	}
}

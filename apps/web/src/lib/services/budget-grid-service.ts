import { and, asc, eq, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { alias } from "drizzle-orm/sqlite-core";
import type * as schema from "../../db/schema";
import {
	budget,
	category,
	categoryGroup,
	financialAccount,
	monthlyBudget,
	target,
	targetSnooze,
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
	TargetsSummary,
} from "../contracts/budget";
import {
	type AccountType,
	addMonths,
	type BudgetMode,
	isValidMinor,
	isValidMonth,
	lastDayOfMonth,
	type Month,
	monthRange,
} from "../contracts/common";
import { generateId } from "../id";
import { resolveDatedTargetCycle } from "../planning/dated-target-cycle";
import { toTargetSpec } from "../planning/target-definition";
import {
	computeCategoryPlan,
	computeTargetProgress,
	type DatedTargetFunding,
} from "../planning/target-progress";
import { requireZeroBasedMode as assertZeroBasedMode } from "./budget-mode-guard";
import { requireCategoryInBudget } from "./category-service";

import { linksToTrackingAccount } from "./ledger-line-items";
import { ServiceError } from "./payee-service";
import {
	type BudgetMoveSource,
	startBudgetMoveBatch,
} from "./recent-moves-service";
import { readScheduledOutflowProjections } from "./scheduled-outflow-projections";

export type { GridCategory, GridData, GridGroup } from "../contracts/budget";

type Db = BunSQLiteDatabase<typeof schema>;

export class BudgetGridError extends ServiceError {
	declare readonly status: 400 | 404 | 409 | 422;

	constructor(message: string, status: 400 | 404 | 409 | 422 = 400) {
		super(status, message);
	}
}

function requireZeroBasedMode(db: Pick<Db, "select">, budgetId: string): void {
	assertZeroBasedMode(db, budgetId, {
		message: "Zero-Based planning mutations are not allowed in Forecast Mode",
		createError: (message, status) => new BudgetGridError(message, status),
	});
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
	| "assigned"
	| "activity"
	| "available"
	| "rollover"
	| "cashOverspent"
	| "creditOverspent"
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

function getCategoryActivity(month: MonthActivity, categoryId: string) {
	return getOrCreate(
		month.categories,
		categoryId,
		(): CategoryActivity => ({
			cash: 0,
			netCreditByAccount: new Map(),
			creditCharges: [],
		}),
	);
}

function readActivity(
	db: Db,
	budgetId: string,
	requestedMonth: Month,
	throughMonth: Month,
	mode: BudgetMode,
	nextMonth: Month | null,
) {
	const zeroBased = mode === "zero_based";
	const month = sql<string>`substr(${transaction.date}, 1, 7)`;
	// A left join produces either the split lines or a single unsplit row, never both.
	const categoryId = sql<
		string | null
	>`case when ${transactionSplit.id} is null then ${transaction.categoryId} else ${transactionSplit.categoryId} end`;
	const amount = sql<number>`case when ${transactionSplit.id} is null then ${transaction.amount} else ${transactionSplit.amount} end`;
	const transferId = sql<
		string | null
	>`case when ${transactionSplit.id} is null then ${transaction.transferTransactionId} else ${transactionSplit.transferTransactionId} end`;
	const accountInBudget = and(
		eq(financialAccount.budgetId, budgetId),
		eq(financialAccount.onBudget, true),
	);
	const through = lte(transaction.date, lastDayOfMonth(throughMonth));
	const categoryTransfer = and(
		isNotNull(categoryId),
		linksToTrackingAccount(db, transferId),
	);
	const cashRows = db
		.select({ month, categoryId, total: sql<number>`sum(${amount})` })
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
				ne(financialAccount.type, "credit_card"),
				or(isNull(transferId), categoryTransfer),
			),
		)
		.groupBy(month, categoryId)
		.all();

	const activity = new Map<Month, MonthActivity>();
	for (const row of cashRows) {
		if (!isValidMonth(row.month)) continue;
		const monthActivity = getOrCreate(activity, row.month, newMonthActivity);
		if (row.categoryId === null) monthActivity.inflows += row.total;
		else getCategoryActivity(monthActivity, row.categoryId).cash += row.total;
	}

	const transfer = alias(transaction, "paired_transfer");
	const transferAccount = alias(financialAccount, "paired_account");
	const cardRows = db
		.select({
			month,
			categoryId,
			accountId: financialAccount.id,
			amount,
			transactionId: transaction.id,
			transferId,
			transferAccountId: transferAccount.id,
			categoryTransfer: sql<boolean>`(${categoryTransfer})`.mapWith(Boolean),
			budgetTransferType: sql<AccountType | null>`case when ${transferAccount.budgetId} = ${budgetId} and ${transferAccount.onBudget} then ${transferAccount.type} end`,
		})
		.from(transaction)
		.innerJoin(financialAccount, eq(transaction.accountId, financialAccount.id))
		.leftJoin(
			transactionSplit,
			eq(transactionSplit.transactionId, transaction.id),
		)
		.leftJoin(transfer, eq(transferId, transfer.id))
		.leftJoin(transferAccount, eq(transfer.accountId, transferAccount.id))
		.where(
			and(accountInBudget, through, eq(financialAccount.type, "credit_card")),
		)
		// Openings precede same-day activity; apply split credits before charges on the same transaction.
		.orderBy(
			asc(transaction.date),
			...(zeroBased
				? [
						asc(sql`${transaction.entryKind} <> 'opening'`),
						asc(transaction.createdAt),
					]
				: []),
			asc(transaction.id),
			asc(sql`${amount} < 0`),
			asc(transactionSplit.createdAt),
			asc(transactionSplit.id),
		)
		.all();

	const cardBalances = new Map<string, number>();
	const requestedCardBalances = new Map<string, number>();
	const nextCardBalances = new Map<string, number>();
	const unmatchedCardTransferCash = new Map<string, number>();
	for (const row of cardRows) {
		if (!isValidMonth(row.month)) continue;
		const balance = cardBalances.get(row.accountId) ?? 0;
		const nextBalance = balance + row.amount;
		cardBalances.set(row.accountId, nextBalance);
		if (zeroBased && row.month <= requestedMonth)
			requestedCardBalances.set(row.accountId, nextBalance);
		if (nextMonth !== null && row.month <= nextMonth)
			nextCardBalances.set(row.accountId, nextBalance);
		// Only the change above zero is cash; the rest changes card debt.
		const cash = zeroBased
			? Math.max(0, nextBalance) - Math.max(0, balance)
			: 0;
		const credit = row.amount - cash;
		const monthActivity = getOrCreate(activity, row.month, newMonthActivity);
		if (
			row.budgetTransferType === "checking" ||
			row.budgetTransferType === "savings" ||
			row.budgetTransferType === "cash"
		) {
			addAmount(monthActivity.cardPayments, row.accountId, -credit);
			continue;
		}
		if (row.transferId !== null && !row.categoryTransfer) {
			if (
				zeroBased &&
				row.budgetTransferType === "credit_card" &&
				row.transferAccountId !== null
			) {
				const pair = JSON.stringify([row.transactionId, row.transferId].sort());
				const otherCash = unmatchedCardTransferCash.get(pair);
				if (otherCash === undefined) {
					unmatchedCardTransferCash.set(pair, cash);
				} else {
					unmatchedCardTransferCash.delete(pair);
					// Cash moved between cards cancels out; only newly created cash or cash used to pay debt remains.
					const netCash = cash + otherCash;
					if (netCash > 0) monthActivity.inflows += netCash;
					else if (netCash < 0) {
						const destination =
							row.amount > 0 ? row.accountId : row.transferAccountId;
						addAmount(monthActivity.cardPayments, destination, netCash);
					}
				}
			}
			continue;
		}
		if (row.categoryId === null) {
			monthActivity.inflows += zeroBased ? cash : Math.max(0, row.amount);
			continue;
		}
		const catActivity = getCategoryActivity(monthActivity, row.categoryId);
		catActivity.cash += cash;
		if (credit !== 0)
			addAmount(catActivity.netCreditByAccount, row.accountId, credit);
		if (credit < 0)
			catActivity.creditCharges.push({
				accountId: row.accountId,
				amount: -credit,
			});
	}
	return { activityByMonth: activity, requestedCardBalances, nextCardBalances };
}

function regularCategoryBalance(
	assigned: number,
	carryover: number,
	activity: CategoryActivity | undefined,
	historicalFunding: Map<string, number>,
	paymentActivity: Map<string, number>,
	creditOverspentByCard?: Map<string, number>,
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
		const unfunded = amount - funded;
		creditOverspent += unfunded;
		if (creditOverspentByCard && unfunded > 0)
			addAmount(creditOverspentByCard, charge.accountId, unfunded);
		available -= amount;
		remainingCharges.set(charge.accountId, remaining - amount);
		addAmount(historicalFunding, charge.accountId, funded);
		addAmount(paymentActivity, charge.accountId, funded);
	}
	return {
		assigned,
		activity: totalActivity,
		available,
		rollover: carryover,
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
		return this.getGridPlanningData(budgetId, month).grid;
	}

	getGridPlanningData(
		budgetId: string,
		month: Month,
		projectedAssignments?: ReadonlyMap<string, number>,
	) {
		if (!isValidMonth(month)) throw new BudgetGridError("Invalid budget month");
		const budgetRow = this.db
			.select({
				currency: budget.currency,
				mode: budget.mode,
				referenceMonthlyIncome: budget.referenceMonthlyIncome,
			})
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
			.select({
				category,
				target,
				snoozeId: targetSnooze.id,
				cardAccountId: financialAccount.id,
			})
			.from(category)
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.leftJoin(target, eq(target.categoryId, category.id))
			.leftJoin(
				targetSnooze,
				and(
					eq(targetSnooze.categoryId, target.categoryId),
					eq(targetSnooze.month, month),
				),
			)
			.leftJoin(
				financialAccount,
				and(
					eq(category.linkedAccountId, financialAccount.id),
					eq(financialAccount.budgetId, budgetId),
					eq(financialAccount.onBudget, true),
					eq(financialAccount.type, "credit_card"),
				),
			)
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
		// Auto-Assign can reproject the viewed month without writing assignments or audit entries.
		if (projectedAssignments?.size) {
			const assignments = getOrCreate(
				assignmentsByMonth,
				month,
				() => new Map(),
			);
			for (const [categoryId, amount] of projectedAssignments)
				assignments.set(categoryId, amount);
		}
		const zeroBased = budgetRow.mode === "zero_based";
		const nextMonth =
			zeroBased && month !== "9999-12" ? addMonths(month, 1) : null;
		const balancesThroughMonth =
			nextMonth !== null && nextMonth > lastMonth ? nextMonth : lastMonth;
		const { activityByMonth, requestedCardBalances, nextCardBalances } =
			readActivity(
				this.db,
				budgetId,
				month,
				balancesThroughMonth,
				budgetRow.mode,
				nextMonth,
			);
		for (const activeMonth of activityByMonth.keys()) {
			if (activeMonth < firstMonth) firstMonth = activeMonth;
		}

		const datedFundingByMonth = new Map<
			Month,
			Map<string, DatedTargetFunding>
		>();
		const refillTargetsByStartMonth = new Map<
			Month,
			{ categoryId: string; funding: DatedTargetFunding }[]
		>();
		const targetMonths = nextMonth === null ? [month] : [month, nextMonth];
		for (const { category: cat, target: savedTarget } of categoryRows) {
			if (!savedTarget) continue;
			for (const targetMonth of targetMonths) {
				const cycle = resolveDatedTargetCycle(savedTarget, targetMonth);
				if (!cycle) continue;
				const funding: DatedTargetFunding = {
					cycle,
					assignedBeforeMonth: 0,
					availableAtCycleStart: 0,
					availableAtMonthStart: 0,
				};
				getOrCreate(datedFundingByMonth, targetMonth, () => new Map()).set(
					cat.id,
					funding,
				);
				if (savedTarget.rolloverBehavior === "refill_up_to") {
					getOrCreate(
						refillTargetsByStartMonth,
						cycle.startMonth,
						() => [],
					).push({ categoryId: cat.id, funding });
				}
			}
		}
		const carryover = new Map<string, number>();
		const historicalFunding = new Map<string, Map<string, number>>();
		const requestedBalances = new Map<string, CategoryBalance>();
		const nextBalances = new Map<string, CategoryBalance>();
		const requestedCreditOverspentByCard = new Map<string, number>();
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
		for (const currentMonth of monthRange(firstMonth, balancesThroughMonth)) {
			const monthlyActivity =
				activityByMonth.get(currentMonth) ?? newMonthActivity();
			const monthlyAssignments = assignmentsByMonth.get(currentMonth);
			for (const { categoryId, funding } of refillTargetsByStartMonth.get(
				currentMonth,
			) ?? []) {
				funding.availableAtCycleStart = Math.max(
					0,
					carryover.get(categoryId) ?? 0,
				);
			}
			for (const [targetMonth, datedFunding] of datedFundingByMonth) {
				if (currentMonth === targetMonth) {
					for (const [categoryId, funding] of datedFunding)
						funding.availableAtMonthStart = Math.max(
							0,
							carryover.get(categoryId) ?? 0,
						);
				} else if (currentMonth < targetMonth) {
					for (const [categoryId, assigned] of monthlyAssignments ?? []) {
						const funding = datedFunding.get(categoryId);
						if (funding && currentMonth >= funding.cycle.startMonth)
							funding.assignedBeforeMonth += assigned;
					}
				}
			}
			// The extra month for Targets Summary must not extend the Ready to Assign horizon.
			if (currentMonth <= lastMonth) {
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
					for (const value of carryover.values())
						leftoverFromLastMonth += value;
				} else if (currentMonth > month)
					minimumUnassigned = Math.min(minimumUnassigned, unassigned);
			}
			const balances =
				currentMonth === month
					? requestedBalances
					: currentMonth === nextMonth
						? nextBalances
						: undefined;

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
					currentMonth === month ? requestedCreditOverspentByCard : undefined,
				);
				priorCashOverspent += balance.cashOverspent;
				carryover.set(cat.id, Math.max(0, balance.available));
				balances?.set(cat.id, balance);
			}
			for (const { category: cat } of categoryRows) {
				if (cat.linkedAccountId === null) continue;
				const assigned = monthlyAssignments?.get(cat.id) ?? 0;
				const direct = monthlyActivity.categories.get(cat.id);
				let activity =
					(paymentActivity.get(cat.linkedAccountId) ?? 0) + (direct?.cash ?? 0);
				for (const net of direct?.netCreditByAccount.values() ?? [])
					activity += net;
				const rollover = carryover.get(cat.id) ?? 0;
				const available = rollover + assigned + activity;
				carryover.set(cat.id, available);
				balances?.set(cat.id, {
					assigned,
					activity,
					available,
					rollover,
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
		const targetsSummary: TargetsSummary | null = zeroBased
			? {
					currentMonthTotal: 0,
					snoozedCount: 0,
					snoozedSubtotal: 0,
					nextMonthTotal: nextMonth === null ? null : 0,
					referenceMonthlyIncome: budgetRow.referenceMonthlyIncome,
					incomeDelta: null,
				}
			: null;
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
		const scheduledOutflows = readScheduledOutflowProjections(
			this.db,
			budgetId,
			month,
			true,
		);
		for (const {
			category: cat,
			target: goal,
			snoozeId,
			cardAccountId,
		} of categoryRows) {
			// biome-ignore lint/style/noNonNullAssertion: every category is simulated in the requested month
			const balance = requestedBalances.get(cat.id)!;
			// biome-ignore lint/style/noNonNullAssertion: all category groups belong to the same budget
			const group = groupsById.get(cat.groupId)!;
			const schedule = scheduledOutflows.get(cat.id);
			const targetSpec = goal ? toTargetSpec(goal) : null;
			const plan = computeCategoryPlan({
				...balance,
				month,
				target: targetSpec,
				datedFunding: datedFundingByMonth.get(month)?.get(cat.id),
				targetSnoozed: snoozeId !== null,
				cardPayment:
					zeroBased && cardAccountId !== null
						? {
								debt: Math.max(
									0,
									-(requestedCardBalances.get(cardAccountId) ?? 0),
								),
								creditOverspent:
									requestedCreditOverspentByCard.get(cardAccountId) ?? 0,
							}
						: undefined,
				scheduledOutflow: schedule?.scheduledOutflow ?? 0,
				scheduledCount: schedule?.scheduledCount ?? 0,
			});
			if (targetsSummary && targetSpec) {
				const baseline = plan.targetProgress?.baseline ?? 0;
				targetsSummary.currentMonthTotal += baseline;
				if (plan.targetSnoozed) {
					targetsSummary.snoozedCount++;
					targetsSummary.snoozedSubtotal += baseline;
				}
				const nextBalance = nextBalances.get(cat.id);
				if (
					nextMonth !== null &&
					nextBalance &&
					targetsSummary.nextMonthTotal !== null
				) {
					const nextProgress = computeTargetProgress({
						...nextBalance,
						month: nextMonth,
						target: targetSpec,
						datedFunding: datedFundingByMonth.get(nextMonth)?.get(cat.id),
						cardPayment:
							cardAccountId !== null
								? {
										debt: Math.max(
											0,
											-(nextCardBalances.get(cardAccountId) ?? 0),
										),
									}
								: undefined,
					});
					targetsSummary.nextMonthTotal += nextProgress?.baseline ?? 0;
				}
			}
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
		if (targetsSummary && targetsSummary.referenceMonthlyIncome !== null)
			targetsSummary.incomeDelta =
				targetsSummary.referenceMonthlyIncome -
				targetsSummary.currentMonthTotal;
		const grid: GridData = {
			readyToAssign: minimumUnassigned,
			readyToAssignBreakdown,
			summary,
			targetsSummary,
			currency: budgetRow.currency,
			month,
			groups,
		};
		return { grid, scheduledOutflows };
	}

	assignMoney(
		budgetId: string,
		categoryId: string,
		month: Month,
		amount: number,
		actorUserId: string,
	): void {
		if (!isValidMonth(month)) throw new BudgetGridError("Invalid budget month");
		this.db.transaction((tx) => {
			const batch = startBudgetMoveBatch(
				tx,
				budgetId,
				month,
				"assign",
				actorUserId,
			);
			requireZeroBasedMode(tx, budgetId);
			requireCategoryInBudget(tx, budgetId, categoryId);
			const before = readAssigned(tx, categoryId, month);
			writeAssigned(tx, categoryId, month, amount);
			batch.recordAssignment(categoryId, before, amount);
		});
	}

	/**
	 * Sets each Category's **Assigned** for `month` to an absolute amount, as
	 * one Recent Moves batch and one transaction: a refusal on any row applies
	 * none. `source` records the Personal Access Token behind an `/api/v1` call.
	 */
	setAssignments(
		budgetId: string,
		month: Month,
		assignments: readonly { categoryId: string; assigned: number }[],
		actorUserId: string,
		source?: BudgetMoveSource,
	): void {
		if (!isValidMonth(month)) throw new BudgetGridError("Invalid budget month");
		const seen = new Set<string>();
		for (const { categoryId } of assignments) {
			if (seen.has(categoryId))
				throw new BudgetGridError("Duplicate Category in assignments");
			seen.add(categoryId);
		}
		this.db.transaction((tx) => {
			const batch = startBudgetMoveBatch(
				tx,
				budgetId,
				month,
				"assign",
				actorUserId,
				source,
			);
			requireZeroBasedMode(tx, budgetId);
			for (const { categoryId, assigned } of assignments) {
				requireCategoryInBudget(tx, budgetId, categoryId);
				const before = readAssigned(tx, categoryId, month);
				writeAssigned(tx, categoryId, month, assigned);
				batch.recordAssignment(categoryId, before, assigned);
			}
		});
	}

	/**
	 * The stored **Assigned** rows of `month` with the **Budget Revision** each
	 * last changed at. Categories never assigned in the month have no row.
	 */
	listAssignments(
		budgetId: string,
		month: Month,
	): { id: string; categoryId: string; updatedRevision: number }[] {
		return this.db
			.select({
				id: monthlyBudget.id,
				categoryId: monthlyBudget.categoryId,
				updatedRevision: monthlyBudget.updatedRevision,
			})
			.from(monthlyBudget)
			.innerJoin(category, eq(monthlyBudget.categoryId, category.id))
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.where(
				and(
					eq(categoryGroup.budgetId, budgetId),
					eq(monthlyBudget.month, month),
				),
			)
			.all();
	}

	applyAssignmentBatch(
		budgetId: string,
		{ month, changes }: AssignmentBatchInput,
		actorUserId: string,
	): void {
		if (!isValidMonth(month) || !Array.isArray(changes))
			throw new BudgetGridError("Invalid assignment batch");
		const seen = new Set<string>();
		this.db.transaction((tx) => {
			const batch = startBudgetMoveBatch(
				tx,
				budgetId,
				month,
				"assign",
				actorUserId,
			);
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
				batch.recordAssignment(categoryId, before, after);
			}
		});
	}

	moveMoney(
		budgetId: string,
		{ fromCategoryId, toCategoryId, month, amount }: MoveMoneyInput,
		actorUserId: string,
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
			const batch = startBudgetMoveBatch(
				tx,
				budgetId,
				month,
				"move",
				actorUserId,
			);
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
			batch.recordMove(fromCategoryId, toCategoryId, amount);
		});
	}
}

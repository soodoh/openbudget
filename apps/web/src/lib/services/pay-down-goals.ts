import {
	and,
	eq,
	gt,
	gte,
	inArray,
	isNotNull,
	lte,
	notInArray,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import {
	category,
	financialAccount,
	goal,
	goalLiabilityLink,
	transaction,
	transactionSplit,
} from "@/db/schema";
import {
	addMonths,
	lastDayOfMonth,
	type Minor,
	type Month,
} from "@/lib/contracts/common";
import { isForecastExpenseGroup } from "@/lib/contracts/forecast";
import {
	type DoubleCountConflict,
	type GoalLiabilityDto,
	isTrackedByGoal,
	type LiabilityAccountDto,
	type LiabilityLinkInput,
	type LiabilityTerms,
	liabilityAccountRefusal,
	liabilityTermsRefusal,
	type SetLiabilityTrackingInput,
} from "@/lib/contracts/goals";
import type { AccountSummary } from "@/lib/contracts/ledger";
import { generateId } from "@/lib/id";
import { buildForecastRows } from "@/lib/planning/forecast-month-engine";
import { combinedMinimumPayment } from "@/lib/planning/pay-down-projection";
import { requireAccount } from "./account-service";
import {
	requireForecastCategory,
	requireForecastPlanning,
} from "./forecast-guards";
import {
	applyForecastPlannedChange,
	loadPlannedResolver,
	planForecastPlannedEdit,
} from "./forecast-plan-store";
import { loadForecastStructure } from "./forecast-structure";
import { resolveLiabilityTerms } from "./liability-terms";
import { type DbExecutor, ServiceError } from "./payee-service";

type GoalRow = typeof goal.$inferSelect;
type OverlapCategory = DoubleCountConflict["categories"][number];

/**
 * How many months before the current one a categorized payment still says which
 * Category pays a liability. One that stopped being used is then let go.
 */
const PAYMENT_LOOKBACK_MONTHS = 3;

/** What reading or changing a Budget's liability links needs to know. */
export interface LiabilityContext {
	budgetId: string;
	/** The current budget month. */
	month: Month;
	/** Every account of the Budget, in account order. */
	accounts: readonly AccountSummary[];
	/** **Loan Account** profile terms by account ID (`LoanTermsProvider`). */
	loanTerms: ReadonlyMap<string, LiabilityTerms>;
}

/** Whether a Goal counts in Planned Goals. */
export function isActiveGoal(
	row: Pick<GoalRow, "isArchived" | "isCompleted">,
): boolean {
	return !row.isArchived && !row.isCompleted;
}

/**
 * What a Goal plans each month. An active Pay Down Goal that tracks none of
 * `liabilities` plans nothing, whatever it stores: an account can close or
 * change type without the Goal being written.
 */
export function goalMonthlyPlanned(
	row: Pick<GoalRow, "kind" | "isArchived" | "isCompleted" | "monthlyPlanned">,
	liabilities: readonly Pick<
		GoalLiabilityDto,
		"trackingPath" | "ineligibleReason"
	>[],
): Minor {
	const plansNothing =
		row.kind === "pay_down" &&
		isActiveGoal(row) &&
		!liabilities.some(isTrackedByGoal);
	return plansNothing ? 0 : row.monthlyPlanned;
}

/**
 * Sum of what the Budget's active Goals plan each month, without the balances
 * and loan terms a `LiabilityContext` loads.
 */
export function sumActiveGoalMonthlyPlanned(
	db: DbExecutor,
	budgetId: string,
): Minor {
	const links = db
		.select({
			goalId: goalLiabilityLink.goalId,
			trackingPath: goalLiabilityLink.trackingPath,
			type: financialAccount.type,
			onBudget: financialAccount.onBudget,
			closed: financialAccount.closed,
		})
		.from(goalLiabilityLink)
		.innerJoin(goal, eq(goal.id, goalLiabilityLink.goalId))
		.innerJoin(
			financialAccount,
			eq(financialAccount.id, goalLiabilityLink.accountId),
		)
		.where(eq(goal.budgetId, budgetId))
		.all();
	return db
		.select()
		.from(goal)
		.where(eq(goal.budgetId, budgetId))
		.all()
		.filter(isActiveGoal)
		.reduce(
			(sum, row) =>
				sum +
				goalMonthlyPlanned(
					row,
					links
						.filter(({ goalId }) => goalId === row.id)
						.map((link) => ({
							trackingPath: link.trackingPath,
							ineligibleReason: liabilityAccountRefusal(link),
						})),
				),
			0,
		);
}

/** What is owed on a liability, whose balance is negative while in debt. */
function debtBalance({ workingBalance }: AccountSummary): Minor {
	return Math.max(0, -workingBalance);
}

/** Every account a Pay Down Goal can link to, in account order. */
export function liabilityAccounts({
	accounts,
	loanTerms,
}: LiabilityContext): LiabilityAccountDto[] {
	return accounts
		.filter((account) => liabilityAccountRefusal(account) === null)
		.map((account) => ({
			accountId: account.id,
			accountName: account.name,
			accountType: account.type,
			debtBalance: debtBalance(account),
			loanTerms: loanTerms.get(account.id) ?? null,
		}));
}

/** The liabilities of each of the Budget's Goals, in account order. */
export function loadGoalLiabilities(
	db: DbExecutor,
	{ budgetId, accounts, loanTerms }: LiabilityContext,
): Map<string, GoalLiabilityDto[]> {
	const links = db
		.select({ link: goalLiabilityLink, expenseCategoryName: category.name })
		.from(goalLiabilityLink)
		.innerJoin(goal, eq(goal.id, goalLiabilityLink.goalId))
		.leftJoin(category, eq(category.id, goalLiabilityLink.expenseCategoryId))
		.where(eq(goal.budgetId, budgetId))
		.all();
	const byGoal = new Map<string, GoalLiabilityDto[]>();
	for (const account of accounts) {
		for (const { link, expenseCategoryName } of links) {
			if (link.accountId !== account.id) continue;
			const terms = loanTerms.get(account.id);
			const liabilities = byGoal.get(link.goalId) ?? [];
			liabilities.push({
				accountId: account.id,
				accountName: account.name,
				accountType: account.type,
				debtBalance: debtBalance(account),
				trackingPath: link.trackingPath,
				expenseCategoryId: link.expenseCategoryId,
				expenseCategoryName,
				...resolveLiabilityTerms(terms, link),
				hasLoanProfile: terms !== undefined,
				ineligibleReason: liabilityAccountRefusal(account),
			});
			byGoal.set(link.goalId, liabilities);
		}
	}
	return byGoal;
}

/**
 * The Categories on recent payment transfers into each account: a whole
 * transfer's own, or that of the split line that paid it.
 */
function loadPaymentCategories(
	db: DbExecutor,
	month: Month,
	accountIds: string[],
): Map<string, Set<string>> {
	const received = alias(transaction, "received");
	const payer = alias(transaction, "payer");
	const recentPayments = and(
		inArray(received.accountId, accountIds),
		gt(received.amount, 0),
		eq(received.isHidden, false),
		gte(received.date, `${addMonths(month, -PAYMENT_LOOKBACK_MONTHS)}-01`),
		lte(received.date, lastDayOfMonth(month)),
	);
	const whole = db
		.selectDistinct({
			accountId: received.accountId,
			categoryId: payer.categoryId,
		})
		.from(received)
		.innerJoin(payer, eq(payer.transferTransactionId, received.id))
		.where(and(recentPayments, isNotNull(payer.categoryId)))
		.all();
	const splitLines = db
		.selectDistinct({
			accountId: received.accountId,
			categoryId: transactionSplit.categoryId,
		})
		.from(received)
		.innerJoin(
			transactionSplit,
			eq(transactionSplit.transferTransactionId, received.id),
		)
		.where(and(recentPayments, isNotNull(transactionSplit.categoryId)))
		.all();
	const byAccount = new Map<string, Set<string>>();
	for (const { accountId, categoryId } of [...whole, ...splitLines]) {
		if (categoryId === null) continue;
		const ids = byAccount.get(accountId) ?? new Set();
		byAccount.set(accountId, ids.add(categoryId));
	}
	return byAccount;
}

/**
 * For each of `liabilities`, the expense Categories that also plan its payments
 * this month: the one it links to and those on its recent payments, where they
 * have a Planned amount that **Left to Budget** counts. A Category whose own
 * Planned is suspended (By Group, or Flex-bucket in Flex Layout) has none.
 */
function findOverlappingCategories(
	db: DbExecutor,
	{ budgetId, month }: LiabilityContext,
	liabilities: readonly Pick<
		GoalLiabilityDto,
		"accountId" | "expenseCategoryId"
	>[],
): OverlapCategory[][] {
	if (liabilities.length === 0) return [];
	const { forecastLayout } = requireForecastPlanning(db, budgetId, {
		read: true,
	});
	const { groups, categories } = loadForecastStructure(db, budgetId);
	const plannedIn = loadPlannedResolver(db, budgetId);
	const plannedCategories = new Map<string, OverlapCategory>();
	for (const row of buildForecastRows(forecastLayout, groups, categories)) {
		if (row.target.kind !== "category" || row.groupKind !== "expense") continue;
		const { categoryId } = row.target;
		const planned = plannedIn(row.target, month);
		if (planned > 0) {
			plannedCategories.set(categoryId, {
				categoryId,
				categoryName: row.name,
				planned,
			});
		}
	}
	const paidFrom = loadPaymentCategories(
		db,
		month,
		liabilities.map(({ accountId }) => accountId),
	);
	return liabilities.map(({ accountId, expenseCategoryId }) => {
		const ids = new Set(paidFrom.get(accountId));
		if (expenseCategoryId) ids.add(expenseCategoryId);
		return [...ids]
			.flatMap((id) => plannedCategories.get(id) ?? [])
			.sort(
				(a, b) =>
					Number(b.categoryId === expenseCategoryId) -
						Number(a.categoryId === expenseCategoryId) ||
					b.planned - a.planned ||
					a.categoryName.localeCompare(b.categoryName),
			);
	});
}

/**
 * The **Double-Count Guard** (ADR-0005): every liability that an active Goal in
 * `goalRows` tracks while an expense Category plans its payments too.
 */
export function findDoubleCountConflicts(
	db: DbExecutor,
	context: LiabilityContext,
	goalRows: readonly GoalRow[],
	liabilitiesByGoal: ReadonlyMap<string, GoalLiabilityDto[]>,
): DoubleCountConflict[] {
	const tracked = goalRows
		.filter(isActiveGoal)
		.flatMap((row) =>
			(liabilitiesByGoal.get(row.id) ?? [])
				.filter(isTrackedByGoal)
				.map((liability) => ({ row, liability })),
		);
	const overlaps = findOverlappingCategories(
		db,
		context,
		tracked.map(({ liability }) => liability),
	);
	return tracked.flatMap(({ row, liability }, index) => {
		const categories = overlaps[index];
		if (categories.length === 0) return [];
		return [
			{
				goalId: row.id,
				goalName: row.name,
				accountId: liability.accountId,
				accountName: liability.accountName,
				month: context.month,
				categories,
			},
		];
	});
}

function requireExpenseCategory(
	db: DbExecutor,
	budgetId: string,
	categoryId: string | null | undefined,
): void {
	if (!categoryId) return;
	requireForecastCategory(
		db,
		budgetId,
		categoryId,
		isForecastExpenseGroup,
		"Only expense Categories can pay a liability",
	);
}

function linkScope(goalId: string, accountId: string) {
	return and(
		eq(goalLiabilityLink.goalId, goalId),
		eq(goalLiabilityLink.accountId, accountId),
	);
}

/**
 * Makes `inputs` the Goal's linked liabilities. A kept link keeps its tracking
 * path and every term `inputs` leaves out, even on an account closed since; a
 * new one starts tracked by the Goal. Callers then `requireValidPlan`.
 */
export function replaceGoalLiabilities(
	tx: DbExecutor,
	{ budgetId, loanTerms }: LiabilityContext,
	goalId: string,
	inputs: readonly LiabilityLinkInput[],
): void {
	tx.delete(goalLiabilityLink)
		.where(
			and(
				eq(goalLiabilityLink.goalId, goalId),
				notInArray(
					goalLiabilityLink.accountId,
					inputs.map(({ accountId }) => accountId),
				),
			),
		)
		.run();
	for (const { accountId, ...fields } of inputs) {
		const account = requireAccount(tx, budgetId, accountId);
		requireExpenseCategory(tx, budgetId, fields.expenseCategoryId);
		const existing = tx
			.select()
			.from(goalLiabilityLink)
			.where(linkScope(goalId, accountId))
			.get();
		const refusal = existing ? null : liabilityAccountRefusal(account);
		if (refusal) throw new ServiceError(422, refusal);

		const saved = existing
			? tx
					.update(goalLiabilityLink)
					.set({ ...fields, updatedAt: new Date() })
					.where(eq(goalLiabilityLink.id, existing.id))
					.returning()
					.get()
			: tx
					.insert(goalLiabilityLink)
					.values({
						id: generateId(),
						goalId,
						accountId,
						trackingPath: "pay_down_goal",
						...fields,
					})
					.returning()
					.get();
		const termsRefusal = liabilityTermsRefusal(
			resolveLiabilityTerms(loanTerms.get(accountId), saved),
		);
		if (termsRefusal) throw new ServiceError(422, termsRefusal);
	}
}

/**
 * 422s when an active Pay Down Goal would count its payments wrongly: below its
 * liabilities' combined minimum, with nothing to pay down, or on a liability
 * another active Goal already tracks. An inactive Goal plans nothing.
 */
export function requireValidPlan(
	db: DbExecutor,
	context: LiabilityContext,
	goalId: string,
): void {
	const rows = db
		.select()
		.from(goal)
		.where(eq(goal.budgetId, context.budgetId))
		.all()
		.filter(isActiveGoal);
	const row = rows.find(({ id }) => id === goalId);
	if (!row) return;
	const liabilitiesByGoal = loadGoalLiabilities(db, context);
	const trackedBy = (id: string) =>
		(liabilitiesByGoal.get(id) ?? []).filter(isTrackedByGoal);
	const tracked = trackedBy(goalId);

	for (const other of rows) {
		if (other.id === goalId) continue;
		const shared = trackedBy(other.id).find(({ accountId }) =>
			tracked.some((liability) => liability.accountId === accountId),
		);
		if (shared) {
			throw new ServiceError(
				422,
				`${shared.accountName} is already tracked by the Pay Down Goal ${other.name}`,
			);
		}
	}
	if (tracked.length === 0 && row.monthlyPlanned > 0) {
		throw new ServiceError(
			422,
			"Track at least one liability through this Pay Down Goal to plan a monthly payment",
		);
	}
	if (row.monthlyPlanned < combinedMinimumPayment(tracked)) {
		throw new ServiceError(
			422,
			"Monthly Planned can't be below the linked liabilities' combined minimum payments",
		);
	}
}

/**
 * Moves one liability to `trackingPath`, so its payments are planned in one
 * place at most:
 *
 * - `pay_down_goal` sets every overlapping expense Category's Planned to 0 from
 *   the current month onward, and adds the liability's minimum to the Goal.
 * - `expense_category` and `unplanned` take its minimum back out of the Goal
 *   (all of its Monthly Planned when nothing else is tracked) and leave every
 *   Category's Planned as it is.
 *
 * Call inside the write transaction.
 */
export function setLiabilityTrackingPath(
	tx: DbExecutor,
	context: LiabilityContext,
	goalRow: GoalRow,
	accountId: string,
	input: SetLiabilityTrackingInput,
): void {
	const { budgetId, month } = context;
	const { trackingPath } = input;
	if (!isActiveGoal(goalRow)) {
		throw new ServiceError(
			422,
			"Only an active Pay Down Goal can change how its liabilities are tracked",
		);
	}
	const liabilities = () =>
		loadGoalLiabilities(tx, context).get(goalRow.id) ?? [];
	const before = liabilities();
	const current = before.find((liability) => liability.accountId === accountId);
	if (!current) {
		throw new ServiceError(404, "This liability isn't linked to the Goal");
	}
	if (trackingPath === "pay_down_goal" && current.ineligibleReason) {
		throw new ServiceError(422, current.ineligibleReason);
	}
	requireExpenseCategory(tx, budgetId, input.expenseCategoryId);

	let expenseCategoryId =
		input.expenseCategoryId === undefined
			? current.expenseCategoryId
			: input.expenseCategoryId;
	const [overlapping] = findOverlappingCategories(tx, context, [
		{ accountId, expenseCategoryId },
	]);
	if (
		trackingPath === "expense_category" &&
		input.expenseCategoryId === undefined
	) {
		expenseCategoryId ??= overlapping[0]?.categoryId ?? null;
	}
	tx.update(goalLiabilityLink)
		.set({ trackingPath, expenseCategoryId, updatedAt: new Date() })
		.where(linkScope(goalRow.id, accountId))
		.run();

	if (trackingPath === "pay_down_goal") {
		for (const { categoryId } of overlapping) {
			const target = { kind: "category" as const, categoryId };
			applyForecastPlannedChange(
				tx,
				budgetId,
				target,
				planForecastPlannedEdit(tx, budgetId, target, {
					month,
					amount: 0,
					applyToFuture: true,
				}),
			);
		}
	}

	// The plan is as valid as it was, so a minimum that rose outside the Goal
	// doesn't stop a conflict from being resolved.
	if (trackingPath === current.trackingPath) return;
	const tracked = liabilities().filter(isTrackedByGoal);
	let monthlyPlanned = goalMonthlyPlanned(goalRow, before);
	if (trackingPath === "pay_down_goal") {
		monthlyPlanned += current.minimumPayment;
	} else if (current.trackingPath === "pay_down_goal") {
		monthlyPlanned -= current.minimumPayment;
	}
	tx.update(goal)
		.set({
			monthlyPlanned:
				tracked.length === 0
					? 0
					: Math.max(combinedMinimumPayment(tracked), monthlyPlanned),
		})
		.where(eq(goal.id, goalRow.id))
		.run();
	requireValidPlan(tx, context, goalRow.id);
}

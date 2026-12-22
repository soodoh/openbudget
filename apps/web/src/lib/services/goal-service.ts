import { and, asc, desc, eq, sql } from "drizzle-orm";
import { goal, goalFundAllocation } from "@/db/schema";
import {
	type BudgetRole,
	goalModeRefusal,
	type Minor,
	type Month,
} from "@/lib/contracts/common";
import {
	type AccountAllocationSummary,
	type CreateGoalInput,
	createPayDownGoalInput,
	createSaveUpGoalInput,
	type DoubleCountConflict,
	fundedGoalRefusal,
	fundingAccountRefusal,
	type GoalAllocationSlice,
	type GoalDto,
	type GoalFundAllocationDto,
	type GoalLiabilityDto,
	type GoalListResponse,
	isTrackedByGoal,
	liabilityGoalRefusal,
	type ReorderGoalsInput,
	type ResolveDoubleCountInput,
	reorderGoalsInput,
	resolveDoubleCountInput,
	type SetFundAllocationInput,
	type SetLiabilityTrackingInput,
	setFundAllocationInput,
	setLiabilityTrackingInput,
	type UpdateGoalInput,
	updatePayDownGoalInput,
	updateSaveUpGoalInput,
} from "@/lib/contracts/goals";
import type { AccountSummary } from "@/lib/contracts/ledger";
import { generateId } from "@/lib/id";
import type { FxRateRefresher } from "@/lib/market-data/fx-rate-service";
import { createFxRateService } from "@/lib/market-data/fx-runtime";
import { currentBudgetMonth } from "@/lib/planning/budget-month";
import {
	effectiveAllocation,
	summarizeAccountAllocation,
	trimAllocationsToFit,
} from "@/lib/planning/goal-allocation";
import { computeSaveUpProjection } from "@/lib/planning/goal-projection";
import {
	combinedMinimumPayment,
	computePayDownProjection,
} from "@/lib/planning/pay-down-projection";
import { AccountService, requireAccount } from "./account-service";
import { requireModeAllows } from "./budget-mode-guard";
import {
	clearGoalLinks,
	type GoalLinkTotals,
	loadGoalLinkTotals,
} from "./goal-links";
import { type LoanTermsProvider, loadLoanTerms } from "./liability-terms";
import {
	findDoubleCountConflicts,
	isActiveGoal,
	type LiabilityContext,
	liabilityAccounts,
	loadGoalLiabilities,
	replaceGoalLiabilities,
	requireValidPlan,
	setLiabilityTrackingPath,
} from "./pay-down-goals";
import {
	type DbExecutor,
	type LedgerDb,
	ledgerInput,
	requireBudget,
	requireWriteRole,
	ServiceError,
} from "./payee-service";
import { transitionRulesNamingDeletedRows } from "./transaction-rule-warnings";

type GoalRow = typeof goal.$inferSelect;

/** Which Goals a list returns; its totals and conflicts always cover all. */
export interface GoalListOptions {
	/** Defaults to true. */
	includeArchived?: boolean;
	/** Only Goals changed after this **Budget Revision** (Delta Sync). */
	changedSince?: number;
}

interface GoalFunding {
	accountAllocations: AccountAllocationSummary[];
	allocationsByGoal: ReadonlyMap<string, GoalFundAllocationDto[]>;
}

interface GoalDebts {
	liabilitiesByGoal: ReadonlyMap<string, GoalLiabilityDto[]>;
	conflicts: readonly DoubleCountConflict[];
}

/**
 * Guards every Goal read or write: writes require `Owner`/`Editor` (403
 * otherwise), missing budgets 404, and Zero-Based Mode budgets 422 via the
 * shared `goalModeRefusal` predicate (ADR-0005).
 */
export function requireForecastGoals(
	db: DbExecutor,
	budgetId: string,
	access: { read: true } | { writeAs: BudgetRole },
) {
	if ("writeAs" in access) requireWriteRole(access.writeAs);
	requireModeAllows(db, budgetId, goalModeRefusal, {
		createError: (message, status) => new ServiceError(status, message),
	});
	return requireBudget(db, budgetId);
}

/**
 * Sum of `monthlyPlanned` across active (non-archived, non-completed) Goals
 * for a Forecast Mode Budget, feeding `totals.plannedGoals` and
 * `totals.leftToBudget` in the Forecast planning engine.
 */
export function sumActiveGoalMonthlyPlanned(
	db: DbExecutor,
	budgetId: string,
): Minor {
	const row = db
		.select({
			total: sql<number>`coalesce(sum(${goal.monthlyPlanned}), 0)`,
		})
		.from(goal)
		.where(
			and(
				eq(goal.budgetId, budgetId),
				eq(goal.isArchived, false),
				eq(goal.isCompleted, false),
			),
		)
		.get();
	return row?.total ?? 0;
}

/**
 * Totals every Fund Allocation on the Budget's eligible accounts. `goalRows`
 * must hold all of the Budget's Goals in sort order. An archived Goal keeps its
 * allocations but releases its claim, so it is in no account's slices. An
 * allocation on an account that is no longer eligible (such as a closed one)
 * counts for nothing until the account is eligible again.
 */
function loadGoalFunding(
	db: DbExecutor,
	accounts: readonly AccountSummary[],
	budgetId: string,
	goalRows: GoalRow[],
): GoalFunding {
	const stored = db
		.select({
			goalId: goalFundAllocation.goalId,
			accountId: goalFundAllocation.accountId,
			allocationMode: goalFundAllocation.allocationMode,
			allocatedAmount: goalFundAllocation.allocatedAmount,
		})
		.from(goalFundAllocation)
		.innerJoin(goal, eq(goal.id, goalFundAllocation.goalId))
		.where(eq(goal.budgetId, budgetId))
		.all();
	const allocationsByGoal = new Map<string, GoalFundAllocationDto[]>();
	const accountAllocations = accounts
		.filter((account) => fundingAccountRefusal(account) === null)
		.map((account) => {
			const slices: GoalAllocationSlice[] = [];
			for (const row of goalRows) {
				const allocation = stored.find(
					({ goalId, accountId }) =>
						goalId === row.id && accountId === account.id,
				);
				if (!allocation) continue;
				const { allocationMode } = allocation;
				const amount = effectiveAllocation(allocation, account.workingBalance);
				const goalAllocations = allocationsByGoal.get(row.id) ?? [];
				goalAllocations.push({ accountId: account.id, allocationMode, amount });
				allocationsByGoal.set(row.id, goalAllocations);
				if (!row.isArchived) {
					slices.push({
						goalId: row.id,
						goalName: row.name,
						allocationMode,
						amount,
					});
				}
			}
			return summarizeAccountAllocation(
				{
					accountId: account.id,
					accountName: account.name,
					accountType: account.type,
					accountBalance: account.workingBalance,
				},
				slices,
			);
		});
	return { accountAllocations, allocationsByGoal };
}

function toGoalDto(
	row: GoalRow,
	currentMonth: Month,
	{ accountAllocations, allocationsByGoal }: GoalFunding,
	{ liabilitiesByGoal, conflicts }: GoalDebts,
	linked: GoalLinkTotals | undefined,
): GoalDto {
	const base = {
		id: row.id,
		budgetId: row.budgetId,
		name: row.name,
		monthlyPlanned: row.monthlyPlanned,
		sortOrder: row.sortOrder,
		isCompleted: row.isCompleted,
		isArchived: row.isArchived,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
	if (row.kind === "pay_down") {
		const liabilities = liabilitiesByGoal.get(row.id) ?? [];
		return {
			...base,
			kind: row.kind,
			liabilities,
			hasDoubleCountConflict: conflicts.some(({ goalId }) => goalId === row.id),
			projection: computePayDownProjection({
				debts: liabilities.filter(isTrackedByGoal),
				monthlyPlanned: row.monthlyPlanned,
				currentMonth,
			}),
		};
	}
	const allocations = allocationsByGoal.get(row.id) ?? [];
	return {
		...base,
		kind: row.kind,
		targetAmount: row.targetAmount,
		targetDate: row.targetDate,
		expectedAnnualGrowthBps: row.expectedAnnualGrowthBps,
		allocations,
		hasOverAllocatedAccount: accountAllocations.some(
			({ overAllocated, slices }) =>
				overAllocated > 0 &&
				slices.some(({ goalId, amount }) => goalId === row.id && amount > 0),
		),
		projection: computeSaveUpProjection({
			targetAmount: row.targetAmount,
			targetDate: row.targetDate,
			monthlyPlanned: row.monthlyPlanned,
			expectedAnnualGrowthBps: row.expectedAnnualGrowthBps,
			currentMonth,
			allocated: allocations.reduce((sum, { amount }) => sum + amount, 0),
			contributionsLinked: linked?.contributionsLinked,
			spendFromGoal: linked?.spendFromGoal,
		}),
	};
}

/** 404s on an account outside the Budget and 422s on one that can't fund Goals. */
function requireFundingAccount(
	db: DbExecutor,
	budgetId: string,
	accountId: string,
): void {
	const refusal = fundingAccountRefusal(
		requireAccount(db, budgetId, accountId),
	);
	if (refusal) throw new ServiceError(422, refusal);
}

function allocationScope(goalId: string, accountId: string) {
	return and(
		eq(goalFundAllocation.goalId, goalId),
		eq(goalFundAllocation.accountId, accountId),
	);
}

function deleteAllocation(
	db: DbExecutor,
	goalId: string,
	accountId: string,
): void {
	db.delete(goalFundAllocation).where(allocationScope(goalId, accountId)).run();
}

function applyRequestedGoalOrder(
	orderedIds: string[],
	existingIds: string[],
): string[] {
	const remaining = new Set(existingIds);
	for (const id of orderedIds) {
		if (!remaining.delete(id)) {
			throw new ServiceError(
				400,
				"Reorder contains an unknown or duplicate Goal ID",
			);
		}
	}
	return [...orderedIds, ...remaining];
}

/**
 * Forecast Mode **Goal** service: CRUD, archive, complete and reorder, **Fund
 * Allocations** for **Save Up** **Goals**, and liability tracking with the
 * **Double-Count Guard** for **Pay Down** **Goals** (see `pay-down-goals.ts`),
 * strictly gated to **Forecast Mode** per ADR-0005. Transactions are linked to
 * Goals through `TransactionService` (see `goal-links.ts`); reads here total
 * those links. `list` and `get` value accounts from cached FX rates; `loadAll`
 * and `load` are the reads for an API response, which cache today's rates first
 * (as in `AccountService`).
 */
export class GoalService {
	private readonly accounts: AccountService;

	constructor(
		private readonly db: LedgerDb,
		private readonly fxRates: FxRateRefresher = createFxRateService(db),
		private readonly loanTerms: LoanTermsProvider = loadLoanTerms,
	) {
		this.accounts = new AccountService(db);
	}

	private scope(budgetId: string, goalId: string) {
		return and(eq(goal.budgetId, budgetId), eq(goal.id, goalId));
	}

	private requireGoal(
		db: DbExecutor,
		budgetId: string,
		goalId: string,
	): GoalRow {
		const row = db
			.select()
			.from(goal)
			.where(this.scope(budgetId, goalId))
			.get();
		if (!row) throw new ServiceError(404, "Goal not found");
		return row;
	}

	private liabilityContext(
		db: DbExecutor,
		budgetId: string,
		month: Month,
	): LiabilityContext {
		return {
			budgetId,
			month,
			accounts: this.accounts.list(budgetId),
			loanTerms: this.loanTerms(db, budgetId),
		};
	}

	private loadGoalList(
		db: DbExecutor,
		budgetId: string,
		currentMonth: Month,
		{ includeArchived = true, changedSince }: GoalListOptions = {},
	): GoalListResponse {
		const rows = db
			.select()
			.from(goal)
			.where(eq(goal.budgetId, budgetId))
			.orderBy(asc(goal.sortOrder), asc(goal.createdAt), asc(goal.id))
			.all();
		const context = this.liabilityContext(db, budgetId, currentMonth);
		const funding = loadGoalFunding(db, context.accounts, budgetId, rows);
		const liabilitiesByGoal = loadGoalLiabilities(db, context);
		const conflicts = findDoubleCountConflicts(
			db,
			context,
			rows,
			liabilitiesByGoal,
		);
		const linkTotals = loadGoalLinkTotals(db, budgetId);
		const goals = rows
			.filter(
				(row) =>
					(includeArchived || !row.isArchived) &&
					(changedSince === undefined || row.updatedRevision > changedSince),
			)
			.map((row) =>
				toGoalDto(
					row,
					currentMonth,
					funding,
					{ liabilitiesByGoal, conflicts },
					linkTotals.get(row.id),
				),
			);
		const totalPlannedGoals = rows.reduce(
			(sum, row) => (isActiveGoal(row) ? sum + row.monthlyPlanned : sum),
			0,
		);
		return {
			goals,
			totalPlannedGoals,
			accountAllocations: funding.accountAllocations,
			liabilityAccounts: liabilityAccounts(context),
			doubleCountConflicts: conflicts,
		};
	}

	private loadGoal(
		db: DbExecutor,
		budgetId: string,
		goalId: string,
		currentMonth: Month,
	): GoalDto {
		const found = this.loadGoalList(db, budgetId, currentMonth).goals.find(
			({ id }) => id === goalId,
		);
		if (!found) throw new ServiceError(404, "Goal not found");
		return found;
	}

	/** `list`, after caching today's FX rates for the budget. */
	async loadAll(
		budgetId: string,
		options: GoalListOptions = {},
	): Promise<GoalListResponse> {
		requireForecastGoals(this.db, budgetId, { read: true });
		await this.fxRates.refreshBudgetRates(budgetId);
		return this.list(budgetId, options);
	}

	/** `get`, after caching today's FX rates for the budget. */
	async load(budgetId: string, goalId: string): Promise<GoalDto> {
		requireForecastGoals(this.db, budgetId, { read: true });
		await this.fxRates.refreshBudgetRates(budgetId);
		return this.get(budgetId, goalId);
	}

	list(
		budgetId: string,
		options: GoalListOptions & { now?: Date } = {},
	): GoalListResponse {
		const { timezone } = requireForecastGoals(this.db, budgetId, {
			read: true,
		});
		const currentMonth = currentBudgetMonth(timezone, options.now);
		return this.loadGoalList(this.db, budgetId, currentMonth, options);
	}

	get(budgetId: string, goalId: string, now = new Date()): GoalDto {
		const { timezone } = requireForecastGoals(this.db, budgetId, {
			read: true,
		});
		return this.loadGoal(
			this.db,
			budgetId,
			goalId,
			currentBudgetMonth(timezone, now),
		);
	}

	create(
		budgetId: string,
		rawInput: CreateGoalInput,
		actorRole: BudgetRole,
		now = new Date(),
	): GoalDto {
		return this.db.transaction((tx) => {
			const { timezone } = requireForecastGoals(tx, budgetId, {
				writeAs: actorRole,
			});
			const currentMonth = currentBudgetMonth(timezone, now);
			const last = tx
				.select({ sortOrder: goal.sortOrder })
				.from(goal)
				.where(eq(goal.budgetId, budgetId))
				.orderBy(desc(goal.sortOrder))
				.get();
			const id = generateId();
			const row = { id, budgetId, sortOrder: (last?.sortOrder ?? -1) + 1 };
			if (rawInput?.kind === "pay_down") {
				const { liabilities, ...input } = ledgerInput(
					createPayDownGoalInput,
					rawInput,
				);
				const context = this.liabilityContext(tx, budgetId, currentMonth);
				tx.insert(goal)
					.values({ ...row, ...input, targetAmount: 0 })
					.run();
				replaceGoalLiabilities(tx, context, id, liabilities);
				if (input.monthlyPlanned === undefined) {
					const monthlyPlanned = combinedMinimumPayment(
						loadGoalLiabilities(tx, context).get(id) ?? [],
					);
					tx.update(goal)
						.set({ monthlyPlanned })
						.where(this.scope(budgetId, id))
						.run();
				}
				requireValidPlan(tx, context, id);
			} else {
				const input = ledgerInput(createSaveUpGoalInput, rawInput);
				tx.insert(goal)
					.values({ ...row, ...input })
					.run();
			}
			return this.loadGoal(tx, budgetId, id, currentMonth);
		});
	}

	update(
		budgetId: string,
		goalId: string,
		rawInput: UpdateGoalInput,
		actorRole: BudgetRole,
		now = new Date(),
	): GoalDto {
		return this.db.transaction((tx) => {
			const { timezone } = requireForecastGoals(tx, budgetId, {
				writeAs: actorRole,
			});
			const currentMonth = currentBudgetMonth(timezone, now);
			const { kind } = this.requireGoal(tx, budgetId, goalId);
			if (kind === "pay_down") {
				const { liabilities, ...fields } = ledgerInput(
					updatePayDownGoalInput,
					rawInput,
				);
				const context = this.liabilityContext(tx, budgetId, currentMonth);
				tx.update(goal)
					.set({ ...fields, updatedAt: new Date() })
					.where(this.scope(budgetId, goalId))
					.run();
				if (liabilities) {
					replaceGoalLiabilities(tx, context, goalId, liabilities);
				}
				// A minimum can rise outside the Goal, which mustn't block a rename.
				const { name: _name, ...planFields } = fields;
				if (liabilities || Object.keys(planFields).length > 0) {
					requireValidPlan(tx, context, goalId);
				}
			} else {
				tx.update(goal)
					.set(ledgerInput(updateSaveUpGoalInput, rawInput))
					.where(this.scope(budgetId, goalId))
					.run();
			}
			return this.loadGoal(tx, budgetId, goalId, currentMonth);
		});
	}

	/**
	 * Moves one linked liability between **Pay Down** **Goal**, expense
	 * **Category** and unplanned. The Goal's `monthlyPlanned` and any overlapping
	 * Category's **Planned** change in the same transaction, so the payment is
	 * never counted twice.
	 */
	setLiabilityTracking(
		budgetId: string,
		goalId: string,
		accountId: string,
		rawInput: SetLiabilityTrackingInput,
		actorRole: BudgetRole,
		now = new Date(),
	): GoalListResponse {
		return this.changeLiabilityTracking(
			budgetId,
			goalId,
			accountId,
			actorRole,
			now,
			() => ledgerInput(setLiabilityTrackingInput, rawInput),
		);
	}

	/**
	 * Resolves a **Double-Count Guard** conflict in one transaction: the Goal
	 * keeps the liability and the Category's Planned goes to 0 from the current
	 * month onward, or the Category keeps it and the Goal lets it go. 409 when
	 * the liability isn't double-counted (any more).
	 */
	resolveDoubleCount(
		budgetId: string,
		goalId: string,
		accountId: string,
		rawInput: ResolveDoubleCountInput,
		actorRole: BudgetRole,
		now = new Date(),
	): GoalListResponse {
		return this.changeLiabilityTracking(
			budgetId,
			goalId,
			accountId,
			actorRole,
			now,
			(before) => {
				const { resolution } = ledgerInput(resolveDoubleCountInput, rawInput);
				if (
					!before().doubleCountConflicts.some(
						(conflict) =>
							conflict.goalId === goalId && conflict.accountId === accountId,
					)
				) {
					throw new ServiceError(
						409,
						"This liability is no longer counted twice; refresh to see how it is tracked",
					);
				}
				return {
					trackingPath:
						resolution === "use_pay_down_goal"
							? "pay_down_goal"
							: "expense_category",
				};
			},
		);
	}

	private changeLiabilityTracking(
		budgetId: string,
		goalId: string,
		accountId: string,
		actorRole: BudgetRole,
		now: Date,
		decide: (before: () => GoalListResponse) => SetLiabilityTrackingInput,
	): GoalListResponse {
		return this.db.transaction(
			(tx) => {
				const { timezone } = requireForecastGoals(tx, budgetId, {
					writeAs: actorRole,
				});
				const currentMonth = currentBudgetMonth(timezone, now);
				const goalRow = this.requireGoal(tx, budgetId, goalId);
				const refusal = liabilityGoalRefusal(goalRow.kind);
				if (refusal) throw new ServiceError(422, refusal);
				const list = () => this.loadGoalList(tx, budgetId, currentMonth);
				setLiabilityTrackingPath(
					tx,
					this.liabilityContext(tx, budgetId, currentMonth),
					goalRow,
					accountId,
					decide(list),
				);
				return list();
			},
			{ behavior: "immediate" },
		);
	}

	reorder(
		budgetId: string,
		rawInput: ReorderGoalsInput,
		actorRole: BudgetRole,
		now = new Date(),
	): GoalListResponse {
		return this.db.transaction((tx) => {
			const { timezone } = requireForecastGoals(tx, budgetId, {
				writeAs: actorRole,
			});
			const input = ledgerInput(reorderGoalsInput, rawInput);
			const existing = tx
				.select({ id: goal.id })
				.from(goal)
				.where(eq(goal.budgetId, budgetId))
				.orderBy(asc(goal.sortOrder), asc(goal.createdAt), asc(goal.id))
				.all();
			const nextOrder = applyRequestedGoalOrder(
				input.goalIds,
				existing.map((row) => row.id),
			);
			for (const [sortOrder, id] of nextOrder.entries()) {
				tx.update(goal)
					.set({ sortOrder })
					.where(this.scope(budgetId, id))
					.run();
			}
			return this.loadGoalList(tx, budgetId, currentBudgetMonth(timezone, now));
		});
	}

	/**
	 * Sets, or with a `fixed_amount` of 0 removes, a Goal's **Fund Allocation**
	 * on one account. Claiming more than the account holds is allowed: the
	 * overflow is reported so a member can **Trim to fit**.
	 */
	setAllocation(
		budgetId: string,
		goalId: string,
		accountId: string,
		rawInput: SetFundAllocationInput,
		actorRole: BudgetRole,
		now = new Date(),
	): GoalListResponse {
		return this.db.transaction(
			(tx) => {
				const { timezone } = requireForecastGoals(tx, budgetId, {
					writeAs: actorRole,
				});
				const input = ledgerInput(setFundAllocationInput, rawInput);
				const { kind } = this.requireGoal(tx, budgetId, goalId);
				const goalRefusal = fundedGoalRefusal(kind);
				if (goalRefusal) throw new ServiceError(422, goalRefusal);
				requireFundingAccount(tx, budgetId, accountId);

				if (
					input.allocationMode === "fixed_amount" &&
					input.allocatedAmount === 0
				) {
					deleteAllocation(tx, goalId, accountId);
				} else {
					const values = {
						allocationMode: input.allocationMode,
						allocatedAmount:
							input.allocationMode === "fixed_amount"
								? input.allocatedAmount
								: 0,
					};
					tx.insert(goalFundAllocation)
						.values({ id: generateId(), goalId, accountId, ...values })
						.onConflictDoUpdate({
							target: [goalFundAllocation.goalId, goalFundAllocation.accountId],
							set: { ...values, updatedAt: new Date() },
						})
						.run();
				}
				return this.loadGoalList(
					tx,
					budgetId,
					currentBudgetMonth(timezone, now),
				);
			},
			{ behavior: "immediate" },
		);
	}

	/**
	 * **Trim to fit**: reduces an over-allocated account's Fund Allocations in
	 * one transaction, last Goal in sort order first, until none of it is
	 * over-allocated. An account that already fits is left as it is.
	 */
	trimToFit(
		budgetId: string,
		accountId: string,
		actorRole: BudgetRole,
		now = new Date(),
	): GoalListResponse {
		return this.db.transaction(
			(tx) => {
				const { timezone } = requireForecastGoals(tx, budgetId, {
					writeAs: actorRole,
				});
				requireFundingAccount(tx, budgetId, accountId);
				const currentMonth = currentBudgetMonth(timezone, now);
				const before = this.loadGoalList(tx, budgetId, currentMonth);
				const account = before.accountAllocations.find(
					(summary) => summary.accountId === accountId,
				);
				const trimmed = account ? trimAllocationsToFit(account) : [];
				if (trimmed.length === 0) return before;
				for (const { goalId, amount } of trimmed) {
					if (amount === 0) {
						deleteAllocation(tx, goalId, accountId);
						continue;
					}
					tx.update(goalFundAllocation)
						.set({ allocationMode: "fixed_amount", allocatedAmount: amount })
						.where(allocationScope(goalId, accountId))
						.run();
				}
				return this.loadGoalList(tx, budgetId, currentMonth);
			},
			{ behavior: "immediate" },
		);
	}

	/**
	 * Deletes a Goal. Rows linked to it stay in the ledger, unlinked, and a
	 * Transaction Rule that links to it is turned off and flagged.
	 */
	delete(
		budgetId: string,
		goalId: string,
		actorRole: BudgetRole,
	): { deleted: true } {
		return this.db.transaction((tx) => {
			requireForecastGoals(tx, budgetId, { writeAs: actorRole });
			const { id, name } = this.requireGoal(tx, budgetId, goalId);
			clearGoalLinks(tx, goalId);
			transitionRulesNamingDeletedRows(tx, budgetId, "goal", [{ id, name }]);
			tx.delete(goal).where(this.scope(budgetId, goalId)).run();
			return { deleted: true };
		});
	}
}

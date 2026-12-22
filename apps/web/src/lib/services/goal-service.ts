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
	type CreateSaveUpGoalInput,
	createSaveUpGoalInput,
	fundedGoalRefusal,
	fundingAccountRefusal,
	type GoalAllocationSlice,
	type GoalDto,
	type GoalFundAllocationDto,
	type GoalListResponse,
	type ReorderGoalsInput,
	reorderGoalsInput,
	type SetFundAllocationInput,
	setFundAllocationInput,
	type UpdateGoalInput,
	updateGoalInput,
} from "@/lib/contracts/goals";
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
import { AccountService, requireAccount } from "./account-service";
import { requireModeAllows } from "./budget-mode-guard";
import {
	clearGoalLinks,
	type GoalLinkTotals,
	loadGoalLinkTotals,
} from "./goal-links";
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

interface GoalFunding {
	accountAllocations: AccountAllocationSummary[];
	allocationsByGoal: ReadonlyMap<string, GoalFundAllocationDto[]>;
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
	accounts: AccountService,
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
		.list(budgetId)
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
	linked: GoalLinkTotals | undefined,
): GoalDto {
	const allocations = allocationsByGoal.get(row.id) ?? [];
	return {
		id: row.id,
		budgetId: row.budgetId,
		kind: row.kind,
		name: row.name,
		targetAmount: row.targetAmount,
		targetDate: row.targetDate,
		monthlyPlanned: row.monthlyPlanned,
		expectedAnnualGrowthBps: row.expectedAnnualGrowthBps,
		sortOrder: row.sortOrder,
		isCompleted: row.isCompleted,
		isArchived: row.isArchived,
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
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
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
 * Forecast Mode **Goal** service: CRUD, archive, complete, reorder and
 * **Fund Allocations** for **Save Up** **Goals**, strictly gated to
 * **Forecast Mode** per ADR-0005. Transactions are linked to Goals through
 * `TransactionService` (see `goal-links.ts`); reads here total those links. `list` and `get` value accounts from cached
 * FX rates; `loadAll` and `load` are the reads for an API response, which cache
 * today's rates first (as in `AccountService`).
 */
export class GoalService {
	private readonly accounts: AccountService;

	constructor(
		private readonly db: LedgerDb,
		private readonly fxRates: FxRateRefresher = createFxRateService(db),
	) {
		this.accounts = new AccountService(db);
	}

	private scope(budgetId: string, goalId: string) {
		return and(eq(goal.budgetId, budgetId), eq(goal.id, goalId));
	}

	private loadGoalList(
		db: DbExecutor,
		budgetId: string,
		currentMonth: Month,
		includeArchived = true,
	): GoalListResponse {
		const rows = db
			.select()
			.from(goal)
			.where(eq(goal.budgetId, budgetId))
			.orderBy(asc(goal.sortOrder), asc(goal.createdAt), asc(goal.id))
			.all();
		const funding = loadGoalFunding(db, this.accounts, budgetId, rows);
		const linkTotals = loadGoalLinkTotals(db, budgetId);
		const goals = rows
			.filter((row) => includeArchived || !row.isArchived)
			.map((row) =>
				toGoalDto(row, currentMonth, funding, linkTotals.get(row.id)),
			);
		const totalPlannedGoals = rows.reduce(
			(sum, row) =>
				!row.isArchived && !row.isCompleted ? sum + row.monthlyPlanned : sum,
			0,
		);
		return {
			goals,
			totalPlannedGoals,
			accountAllocations: funding.accountAllocations,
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
		options: { includeArchived?: boolean } = {},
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
		options: { includeArchived?: boolean; now?: Date } = {},
	): GoalListResponse {
		const { timezone } = requireForecastGoals(this.db, budgetId, {
			read: true,
		});
		const currentMonth = currentBudgetMonth(timezone, options.now);
		return this.loadGoalList(
			this.db,
			budgetId,
			currentMonth,
			options.includeArchived ?? true,
		);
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
		rawInput: CreateSaveUpGoalInput,
		actorRole: BudgetRole,
		now = new Date(),
	): GoalDto {
		return this.db.transaction((tx) => {
			const { timezone } = requireForecastGoals(tx, budgetId, {
				writeAs: actorRole,
			});
			const input = ledgerInput(createSaveUpGoalInput, rawInput);
			const last = tx
				.select({ sortOrder: goal.sortOrder })
				.from(goal)
				.where(eq(goal.budgetId, budgetId))
				.orderBy(desc(goal.sortOrder))
				.get();
			const id = generateId();
			tx.insert(goal)
				.values({
					id,
					budgetId,
					kind: input.kind,
					name: input.name,
					targetAmount: input.targetAmount,
					targetDate: input.targetDate ?? null,
					monthlyPlanned: input.monthlyPlanned,
					expectedAnnualGrowthBps: input.expectedAnnualGrowthBps ?? null,
					sortOrder: (last?.sortOrder ?? -1) + 1,
				})
				.run();
			return this.loadGoal(tx, budgetId, id, currentBudgetMonth(timezone, now));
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
			const input = ledgerInput(updateGoalInput, rawInput);
			const updated = tx
				.update(goal)
				.set({
					...(input.name !== undefined && { name: input.name }),
					...(input.targetAmount !== undefined && {
						targetAmount: input.targetAmount,
					}),
					...(input.targetDate !== undefined && {
						targetDate: input.targetDate,
					}),
					...(input.monthlyPlanned !== undefined && {
						monthlyPlanned: input.monthlyPlanned,
					}),
					...(input.expectedAnnualGrowthBps !== undefined && {
						expectedAnnualGrowthBps: input.expectedAnnualGrowthBps,
					}),
					...(input.isCompleted !== undefined && {
						isCompleted: input.isCompleted,
					}),
					...(input.isArchived !== undefined && {
						isArchived: input.isArchived,
					}),
				})
				.where(this.scope(budgetId, goalId))
				.returning({ id: goal.id })
				.get();
			if (!updated) throw new ServiceError(404, "Goal not found");
			return this.loadGoal(
				tx,
				budgetId,
				goalId,
				currentBudgetMonth(timezone, now),
			);
		});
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
				const goalRow = tx
					.select({ kind: goal.kind })
					.from(goal)
					.where(this.scope(budgetId, goalId))
					.get();
				if (!goalRow) throw new ServiceError(404, "Goal not found");
				const goalRefusal = fundedGoalRefusal(goalRow.kind);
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
			const found = tx
				.select({ id: goal.id, name: goal.name })
				.from(goal)
				.where(this.scope(budgetId, goalId))
				.get();
			if (!found) throw new ServiceError(404, "Goal not found");
			clearGoalLinks(tx, goalId);
			transitionRulesNamingDeletedRows(tx, budgetId, "goal", [found]);
			tx.delete(goal).where(this.scope(budgetId, goalId)).run();
			return { deleted: true };
		});
	}
}

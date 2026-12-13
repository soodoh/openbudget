import { and, asc, desc, eq, sql } from "drizzle-orm";
import { goal } from "@/db/schema";
import {
	type BudgetRole,
	goalModeRefusal,
	type Minor,
	type Month,
} from "@/lib/contracts/common";
import {
	type CreateSaveUpGoalInput,
	createSaveUpGoalInput,
	type GoalDto,
	type GoalListResponse,
	type ReorderGoalsInput,
	reorderGoalsInput,
	type UpdateGoalInput,
	updateGoalInput,
} from "@/lib/contracts/goals";
import { generateId } from "@/lib/id";
import { currentBudgetMonth } from "@/lib/planning/budget-month";
import { computeSaveUpProjection } from "@/lib/planning/goal-projection";
import { requireModeAllows } from "./budget-mode-guard";
import {
	type DbExecutor,
	type LedgerDb,
	ledgerInput,
	requireBudget,
	requireWriteRole,
	ServiceError,
} from "./payee-service";

type GoalRow = typeof goal.$inferSelect;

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

function toGoalDto(row: GoalRow, currentMonth: Month): GoalDto {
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
		projection: computeSaveUpProjection({
			targetAmount: row.targetAmount,
			targetDate: row.targetDate,
			monthlyPlanned: row.monthlyPlanned,
			expectedAnnualGrowthBps: row.expectedAnnualGrowthBps,
			currentMonth,
		}),
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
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
 * Forecast Mode **Goal** lifecycle service: CRUD, archive, complete, and
 * reorder for **Save Up** **Goals**, strictly gated to **Forecast Mode** per
 * ADR-0005.
 */
export class GoalService {
	constructor(private readonly db: LedgerDb) {}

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
			.where(
				includeArchived
					? eq(goal.budgetId, budgetId)
					: and(eq(goal.budgetId, budgetId), eq(goal.isArchived, false)),
			)
			.orderBy(asc(goal.sortOrder), asc(goal.createdAt), asc(goal.id))
			.all();
		const goals = rows.map((row) => toGoalDto(row, currentMonth));
		const totalPlannedGoals = rows.reduce(
			(sum, row) =>
				!row.isArchived && !row.isCompleted ? sum + row.monthlyPlanned : sum,
			0,
		);
		return { goals, totalPlannedGoals };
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
		const row = this.db
			.select()
			.from(goal)
			.where(this.scope(budgetId, goalId))
			.get();
		if (!row) throw new ServiceError(404, "Goal not found");
		return toGoalDto(row, currentBudgetMonth(timezone, now));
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
			const row = tx
				.insert(goal)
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
				.returning()
				.get();
			return toGoalDto(row, currentBudgetMonth(timezone, now));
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
				.returning()
				.get();
			if (!updated) throw new ServiceError(404, "Goal not found");
			return toGoalDto(updated, currentBudgetMonth(timezone, now));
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

	delete(
		budgetId: string,
		goalId: string,
		actorRole: BudgetRole,
	): { deleted: true } {
		return this.db.transaction((tx) => {
			requireForecastGoals(tx, budgetId, { writeAs: actorRole });
			const deleted = tx
				.delete(goal)
				.where(this.scope(budgetId, goalId))
				.returning({ id: goal.id })
				.get();
			if (!deleted) throw new ServiceError(404, "Goal not found");
			return { deleted: true };
		});
	}
}

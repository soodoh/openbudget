import { and, asc, eq } from "drizzle-orm";
import {
	type financialAccount,
	goal,
	goalFundAllocation,
	goalLiabilityLink,
} from "@/db/schema";
import {
	isTrackedByGoal,
	liabilityAccountRefusal,
} from "@/lib/contracts/goals";
import { generateId } from "@/lib/id";
import { isActiveGoal } from "./pay-down-goals";
import type { DbExecutor } from "./payee-service";

/** The old→new id maps a Fresh Start built before it copies Goals. */
export interface GoalCloneContext {
	sourceBudgetId: string;
	targetBudgetId: string;
	/** The open accounts carried over, as the source Budget has them. */
	accounts: readonly (typeof financialAccount.$inferSelect)[];
	accountIds: ReadonlyMap<string, string>;
	categoryIds: ReadonlyMap<string, string>;
}

/**
 * Copies a **Forecast Mode** Budget's Goals that aren't archived into its
 * same-mode Fresh Start (ADR-0005), with their **Fund Allocations** and
 * liability links on carried accounts. Those on closed accounts, archived Goals
 * and the Goal links of transactions stay in the source Budget. An active **Pay
 * Down** **Goal** left with no liability it tracks plans nothing, as when the
 * last one leaves it. Returns the old→new Goal ids.
 */
export function cloneGoals(
	db: DbExecutor,
	{
		sourceBudgetId,
		targetBudgetId,
		accounts,
		accountIds,
		categoryIds,
	}: GoalCloneContext,
): Map<string, string> {
	const accountsById = new Map(
		accounts.map((account) => [account.id, account]),
	);
	const goalIds = new Map<string, string>();
	const rows = db
		.select()
		.from(goal)
		.where(and(eq(goal.budgetId, sourceBudgetId), eq(goal.isArchived, false)))
		.orderBy(asc(goal.sortOrder), asc(goal.createdAt), asc(goal.id))
		.all();
	for (const row of rows) {
		const id = generateId();
		goalIds.set(row.id, id);
		const links = db
			.select()
			.from(goalLiabilityLink)
			.where(eq(goalLiabilityLink.goalId, row.id))
			.all();
		const tracksALiability = links.some((link) => {
			const account = accountsById.get(link.accountId);
			return (
				account !== undefined &&
				isTrackedByGoal({
					trackingPath: link.trackingPath,
					ineligibleReason: liabilityAccountRefusal(account),
				})
			);
		});
		const plansNothing =
			row.kind === "pay_down" && isActiveGoal(row) && !tracksALiability;
		db.insert(goal)
			.values({
				...row,
				id,
				budgetId: targetBudgetId,
				monthlyPlanned: plansNothing ? 0 : row.monthlyPlanned,
				createdAt: undefined,
				updatedAt: undefined,
			})
			.run();

		for (const link of links) {
			const accountId = accountIds.get(link.accountId);
			if (!accountId) continue;
			db.insert(goalLiabilityLink)
				.values({
					...link,
					id: generateId(),
					goalId: id,
					accountId,
					expenseCategoryId: link.expenseCategoryId
						? (categoryIds.get(link.expenseCategoryId) ?? null)
						: null,
					createdAt: undefined,
					updatedAt: undefined,
				})
				.run();
		}

		for (const allocation of db
			.select()
			.from(goalFundAllocation)
			.where(eq(goalFundAllocation.goalId, row.id))
			.all()) {
			const accountId = accountIds.get(allocation.accountId);
			if (!accountId) continue;
			db.insert(goalFundAllocation)
				.values({
					...allocation,
					id: generateId(),
					goalId: id,
					accountId,
					createdAt: undefined,
					updatedAt: undefined,
				})
				.run();
		}
	}
	return goalIds;
}

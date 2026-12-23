import { and, eq, gt } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "../../db/schema";
import {
	budget,
	category,
	categoryGroup,
	financialAccount,
	target,
	targetSnooze,
} from "../../db/schema";
import type { TargetSpec } from "../contracts/budget";
import { type BudgetRole, type Month, monthFromDay } from "../contracts/common";
import {
	canFundCardPayoff,
	canSnoozeCategoryTarget,
	checksStartMonth,
	startsAfterDueMonth,
	type TargetDto,
	type UpsertTargetInput,
} from "../contracts/planning";
import { generateId } from "../id";
import { getTodayInTimezone } from "../planning/occurrences";
import {
	targetDefinitionFromInput,
	toTargetSpec,
} from "../planning/target-definition";
import { requireZeroBasedMode } from "./budget-mode-guard";
import { requireCategoryInBudget } from "./category-service";
import {
	requirePairedTargetAllowed,
	requireTargetDeletable,
} from "./loan-category-pairing";
import { requireWriteRole, ServiceError } from "./payee-service";
import { saveCategoryTarget } from "./target-store";

const TARGETS_MODE_ERROR = "Targets are only available in Zero-Based Mode";

type Db = BunSQLiteDatabase<typeof schema>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

function requireTargetsMode(db: Pick<Db, "select">, budgetId: string): void {
	requireZeroBasedMode(db, budgetId, {
		message: TARGETS_MODE_ERROR,
		createError: (message, status) => new ServiceError(status, message),
	});
}

/** The stored Target `targetId` of the budget, or 404. */
function readTarget(
	db: Pick<Db, "select">,
	budgetId: string,
	targetId: string,
): typeof target.$inferSelect {
	const found = db
		.select({ row: target })
		.from(target)
		.innerJoin(category, eq(target.categoryId, category.id))
		.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
		.where(and(eq(target.id, targetId), eq(categoryGroup.budgetId, budgetId)))
		.get();
	if (!found) throw new ServiceError(404, "Target not found");
	return found.row;
}

/**
 * Validates and saves the Target of `categoryId`, replacing any it has. A
 * Yearly or Custom Target keeps its stored start month, unless
 * `startMonthFromInput` makes the input's win (an explicit update). 422s when
 * a loan paired with the Category doesn't allow the Target.
 */
function writeTarget(
	tx: Tx,
	budgetId: string,
	categoryId: string,
	input: UpsertTargetInput,
	startMonthFromInput = false,
): TargetDto {
	const { linkedAccountId } = requireCategoryInBudget(tx, budgetId, categoryId);
	let startMonth: Month | undefined;
	if (checksStartMonth(input)) {
		const existing = tx
			.select({ startMonth: target.startMonth })
			.from(target)
			.where(eq(target.categoryId, categoryId))
			.get();
		startMonth = startMonthFromInput
			? input.startMonth
			: (existing?.startMonth ?? input.startMonth);
		if (!startMonth) {
			const row = tx
				.select({ timezone: budget.timezone })
				.from(budget)
				.where(eq(budget.id, budgetId))
				.get();
			startMonth = monthFromDay(getTodayInTimezone(row?.timezone));
		}
		if (startsAfterDueMonth(startMonth, input.targetDate)) {
			throw new ServiceError(400, "Invalid target");
		}
	}
	const values = requirePairedTargetAllowed(
		tx,
		categoryId,
		targetDefinitionFromInput(input, startMonth),
	);
	if (values.rolloverBehavior === "cc_payoff_by_date") {
		const card =
			linkedAccountId !== null &&
			tx
				.select({
					type: financialAccount.type,
					onBudget: financialAccount.onBudget,
				})
				.from(financialAccount)
				.where(
					and(
						eq(financialAccount.id, linkedAccountId),
						eq(financialAccount.budgetId, budgetId),
					),
				)
				.get();
		if (!card || !canFundCardPayoff(card))
			throw new ServiceError(
				422,
				"Payoff Targets require a Credit Card Payment Category",
			);
	}
	const row = saveCategoryTarget(tx, categoryId, values);
	return { id: row.id, categoryId: row.categoryId, ...toTargetSpec(row) };
}

export class TargetService {
	constructor(private db: Db) {}

	/**
	 * The budget's Targets; with `sinceRevision`, only those changed after that
	 * **Budget Revision** (a Target Snooze change counts as one).
	 */
	list(budgetId: string, sinceRevision?: number): TargetDto[] {
		return this.selectTargets(budgetId, sinceRevision);
	}

	/**
	 * `list` for `/api/v1`: 404 for a missing budget and 422 unless it is
	 * Zero-Based, since a Forecast Budget has no Targets.
	 */
	listZeroBased(budgetId: string, sinceRevision?: number): TargetDto[] {
		requireTargetsMode(this.db, budgetId);
		return this.selectTargets(budgetId, sinceRevision);
	}

	private selectTargets(budgetId: string, sinceRevision?: number): TargetDto[] {
		return this.db
			.select({ row: target })
			.from(target)
			.innerJoin(category, eq(target.categoryId, category.id))
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.where(
				and(
					eq(categoryGroup.budgetId, budgetId),
					sinceRevision === undefined
						? undefined
						: gt(target.updatedRevision, sinceRevision),
				),
			)
			.all()
			.map(({ row }) => ({
				id: row.id,
				categoryId: row.categoryId,
				...toTargetSpec(row),
			}));
	}

	upsert(
		budgetId: string,
		categoryId: string,
		input: UpsertTargetInput,
		actorRole: BudgetRole,
	): TargetDto {
		requireWriteRole(actorRole);
		return this.db.transaction((tx) => {
			requireTargetsMode(tx, budgetId);
			return writeTarget(tx, budgetId, categoryId, input);
		});
	}

	/**
	 * Like `upsert`, but 409 when the Category already has a Target. `buildInput`
	 * runs after the mode and Category checks, so a Forecast Budget answers 422
	 * whatever the body.
	 */
	create(
		budgetId: string,
		categoryId: string,
		buildInput: () => UpsertTargetInput,
		actorRole: BudgetRole,
	): TargetDto {
		requireWriteRole(actorRole);
		return this.db.transaction((tx) => {
			requireTargetsMode(tx, budgetId);
			requireCategoryInBudget(tx, budgetId, categoryId);
			const existing = tx
				.select({ id: target.id })
				.from(target)
				.where(eq(target.categoryId, categoryId))
				.get();
			if (existing)
				throw new ServiceError(409, "This Category already has a Target");
			return writeTarget(tx, budgetId, categoryId, buildInput());
		});
	}

	/**
	 * Replaces the Target `targetId` with the definition `revise` returns from
	 * its current one. 404 when the budget has no such Target. Unlike `upsert`,
	 * the definition's start month wins over the stored one, so an update can
	 * move it; leaving it out of the definition restarts it at the current month.
	 */
	update(
		budgetId: string,
		targetId: string,
		revise: (current: TargetSpec) => UpsertTargetInput,
		actorRole: BudgetRole,
	): TargetDto {
		requireWriteRole(actorRole);
		return this.db.transaction((tx) => {
			requireTargetsMode(tx, budgetId);
			const current = readTarget(tx, budgetId, targetId);
			return writeTarget(
				tx,
				budgetId,
				current.categoryId,
				revise(toTargetSpec(current)),
				true,
			);
		});
	}

	setSnoozed(
		budgetId: string,
		categoryId: string,
		month: Month,
		snoozed: boolean,
		actorRole: BudgetRole,
	): void {
		requireWriteRole(actorRole);
		this.db.transaction((tx) => {
			requireZeroBasedMode(tx, budgetId, {
				message: TARGETS_MODE_ERROR,
				createError: (message, status) => new ServiceError(status, message),
			});
			const category = requireCategoryInBudget(tx, budgetId, categoryId);
			if (!canSnoozeCategoryTarget(category.linkedAccountId))
				throw new ServiceError(
					422,
					"Credit Card Payment Categories cannot snooze Targets",
				);
			if (snoozed) {
				const existing = tx
					.select({ id: target.id })
					.from(target)
					.where(eq(target.categoryId, categoryId))
					.get();
				if (!existing) throw new ServiceError(404, "Target not found");
				tx.insert(targetSnooze)
					.values({ id: generateId(), categoryId, month })
					.onConflictDoNothing({
						target: [targetSnooze.categoryId, targetSnooze.month],
					})
					.run();
			} else {
				tx.delete(targetSnooze)
					.where(
						and(
							eq(targetSnooze.categoryId, categoryId),
							eq(targetSnooze.month, month),
						),
					)
					.run();
			}
		});
	}

	delete(budgetId: string, categoryId: string, actorRole: BudgetRole): void {
		requireWriteRole(actorRole);
		this.db.transaction((tx) => {
			requireZeroBasedMode(tx, budgetId, {
				message: TARGETS_MODE_ERROR,
				createError: (message, status) => new ServiceError(status, message),
			});
			requireCategoryInBudget(tx, budgetId, categoryId);
			requireTargetDeletable(tx, categoryId);
			tx.delete(target).where(eq(target.categoryId, categoryId)).run();
		});
	}
}

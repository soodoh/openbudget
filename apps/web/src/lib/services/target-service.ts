import { and, eq } from "drizzle-orm";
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
import {
	type BudgetRole,
	isValidMonth,
	type Month,
	monthFromDay,
} from "../contracts/common";
import { type TargetDto, upsertTargetInput } from "../contracts/planning";
import { generateId } from "../id";
import { getTodayInTimezone } from "../planning/occurrences";
import {
	targetDefinitionFromInput,
	toTargetSpec,
} from "../planning/target-definition";
import { requireZeroBasedMode } from "./budget-mode-guard";
import { requireCategoryInBudget } from "./category-service";
import { requireWriteRole, ServiceError } from "./payee-service";

const TARGETS_MODE_ERROR = "Targets are only available in Zero-Based Mode";

type Db = BunSQLiteDatabase<typeof schema>;

export class TargetService {
	constructor(private db: Db) {}

	list(budgetId: string): TargetDto[] {
		return this.db
			.select({ row: target })
			.from(target)
			.innerJoin(category, eq(target.categoryId, category.id))
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.where(eq(categoryGroup.budgetId, budgetId))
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
		rawInput: unknown,
		actorRole: BudgetRole = "editor",
	): TargetDto {
		requireWriteRole(actorRole);
		return this.db.transaction((tx) => {
			requireZeroBasedMode(tx, budgetId, {
				message: TARGETS_MODE_ERROR,
				createError: (message, status) => new ServiceError(status, message),
			});
			const { linkedAccountId } = requireCategoryInBudget(
				tx,
				budgetId,
				categoryId,
			);
			const parsed = upsertTargetInput.safeParse(rawInput);
			if (!parsed.success) throw new ServiceError(400, "Invalid target");

			const input = parsed.data;
			let startMonth: Month | undefined;
			if (
				"cadence" in input &&
				(input.cadence === "yearly" ||
					(input.cadence === "custom" &&
						input.rolloverBehavior !== "cc_payoff_by_date"))
			) {
				const existing = tx
					.select({ startMonth: target.startMonth })
					.from(target)
					.where(eq(target.categoryId, categoryId))
					.get();
				startMonth = existing?.startMonth ?? input.startMonth;
				if (!startMonth) {
					const row = tx
						.select({ timezone: budget.timezone })
						.from(budget)
						.where(eq(budget.id, budgetId))
						.get();
					startMonth = monthFromDay(getTodayInTimezone(row?.timezone));
				}
				if (startMonth > monthFromDay(input.targetDate)) {
					throw new ServiceError(400, "Invalid target");
				}
			}
			const values = targetDefinitionFromInput(input, startMonth);
			if (values.rolloverBehavior === "cc_payoff_by_date") {
				const card =
					linkedAccountId !== null &&
					tx
						.select({ id: financialAccount.id })
						.from(financialAccount)
						.where(
							and(
								eq(financialAccount.id, linkedAccountId),
								eq(financialAccount.budgetId, budgetId),
								eq(financialAccount.onBudget, true),
								eq(financialAccount.type, "credit_card"),
							),
						)
						.get();
				if (!card)
					throw new ServiceError(
						422,
						"Payoff Targets require a Credit Card Payment Category",
					);
			}
			const row = tx
				.insert(target)
				.values({ id: generateId(), categoryId, ...values })
				.onConflictDoUpdate({ target: target.categoryId, set: values })
				.returning()
				.get();
			return { id: row.id, categoryId: row.categoryId, ...toTargetSpec(row) };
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
		if (!isValidMonth(month))
			throw new ServiceError(400, "Invalid budget month");
		this.db.transaction((tx) => {
			requireZeroBasedMode(tx, budgetId, {
				message: TARGETS_MODE_ERROR,
				createError: (message, status) => new ServiceError(status, message),
			});
			const category = requireCategoryInBudget(tx, budgetId, categoryId);
			if (category.linkedAccountId !== null)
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

	delete(
		budgetId: string,
		categoryId: string,
		actorRole: BudgetRole = "editor",
	): void {
		requireWriteRole(actorRole);
		this.db.transaction((tx) => {
			requireZeroBasedMode(tx, budgetId, {
				message: TARGETS_MODE_ERROR,
				createError: (message, status) => new ServiceError(status, message),
			});
			requireCategoryInBudget(tx, budgetId, categoryId);
			tx.delete(target).where(eq(target.categoryId, categoryId)).run();
		});
	}
}

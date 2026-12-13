import { and, eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "../../db/schema";
import {
	budget,
	category,
	categoryGroup,
	financialAccount,
	loanAccountProfile,
	target,
	targetSnooze,
} from "../../db/schema";
import { type BudgetRole, type Month, monthFromDay } from "../contracts/common";
import { pairedLoanTargetProblem } from "../contracts/loans";
import {
	canFundCardPayoff,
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
		input: UpsertTargetInput,
		actorRole: BudgetRole,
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
			let startMonth: Month | undefined;
			if (checksStartMonth(input)) {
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
				if (startsAfterDueMonth(startMonth, input.targetDate)) {
					throw new ServiceError(400, "Invalid target");
				}
			}
			const values = targetDefinitionFromInput(input, startMonth);
			const pairedLoan = tx
				.select({ minimumPayment: loanAccountProfile.minimumPayment })
				.from(loanAccountProfile)
				.where(eq(loanAccountProfile.pairedCategoryId, categoryId))
				.get();
			if (pairedLoan) {
				const problem = pairedLoanTargetProblem(
					values,
					pairedLoan.minimumPayment,
				);
				if (problem) throw new ServiceError(422, problem);
			}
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

	delete(budgetId: string, categoryId: string, actorRole: BudgetRole): void {
		requireWriteRole(actorRole);
		this.db.transaction((tx) => {
			requireZeroBasedMode(tx, budgetId, {
				message: TARGETS_MODE_ERROR,
				createError: (message, status) => new ServiceError(status, message),
			});
			requireCategoryInBudget(tx, budgetId, categoryId);
			const pairedLoan = tx
				.select({ accountId: loanAccountProfile.accountId })
				.from(loanAccountProfile)
				.where(eq(loanAccountProfile.pairedCategoryId, categoryId))
				.get();
			if (pairedLoan) {
				throw new ServiceError(
					422,
					"Unpair the Loan Account before removing its Monthly Debt Payment Target",
				);
			}
			tx.delete(target).where(eq(target.categoryId, categoryId)).run();
		});
	}
}

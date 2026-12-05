import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "../../db/schema";
import { budget, category, categoryGroup, target } from "../../db/schema";
import { type BudgetRole, type Month, monthFromDay } from "../contracts/common";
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
			requireCategoryInBudget(tx, budgetId, categoryId);
			const parsed = upsertTargetInput.safeParse(rawInput);
			if (!parsed.success) throw new ServiceError(400, "Invalid target");

			const input = parsed.data;
			let startMonth: Month | undefined;
			if (
				"cadence" in input &&
				(input.cadence === "yearly" || input.cadence === "custom")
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
			const row = tx
				.insert(target)
				.values({ id: generateId(), categoryId, ...values })
				.onConflictDoUpdate({ target: target.categoryId, set: values })
				.returning()
				.get();
			return { id: row.id, categoryId: row.categoryId, ...toTargetSpec(row) };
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

import { and, eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "../../db/schema";
import { budget, category, categoryGroup, target } from "../../db/schema";
import { isValidDay, isValidMinor, type TargetType } from "../contracts/common";
import type { TargetDto, UpsertTargetInput } from "../contracts/planning";
import { generateId } from "../id";

type Db = BunSQLiteDatabase<typeof schema>;
const types: TargetType[] = [
	"monthly_funding",
	"refill_up_to",
	"balance",
	"balance_by_date",
	"debt_payoff",
];

export class TargetService {
	constructor(private db: Db) {}

	list(budgetId: string): TargetDto[] {
		return this.db
			.select({
				id: target.id,
				categoryId: target.categoryId,
				type: target.type,
				amount: target.amount,
				targetDate: target.targetDate,
				monthlyContribution: target.monthlyContribution,
			})
			.from(target)
			.innerJoin(category, eq(target.categoryId, category.id))
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.where(eq(categoryGroup.budgetId, budgetId))
			.all()
			.map((row) => ({ ...row, type: row.type as TargetType }));
	}

	upsert(
		budgetId: string,
		categoryId: string,
		input: UpsertTargetInput,
	): TargetDto {
		this.requireZeroBasedMode(budgetId);
		this.verifyCategory(budgetId, categoryId);
		if (
			!input ||
			!types.includes(input.type) ||
			!isValidMinor(input.amount) ||
			input.amount < 0 ||
			(input.targetDate != null && !isValidDay(input.targetDate)) ||
			(input.monthlyContribution != null &&
				(!isValidMinor(input.monthlyContribution) ||
					input.monthlyContribution < 0))
		) {
			throw Response.json({ error: "Invalid target" }, { status: 400 });
		}
		const values = {
			type: input.type,
			amount: input.amount,
			targetDate: input.targetDate ?? null,
			monthlyContribution: input.monthlyContribution ?? null,
		};
		const row = this.db
			.insert(target)
			.values({ id: generateId(), categoryId, ...values })
			.onConflictDoUpdate({ target: target.categoryId, set: values })
			.returning()
			.get();
		return { id: row.id, categoryId: row.categoryId, ...values };
	}

	delete(budgetId: string, categoryId: string): void {
		this.requireZeroBasedMode(budgetId);
		this.verifyCategory(budgetId, categoryId);
		this.db.delete(target).where(eq(target.categoryId, categoryId)).run();
	}

	private requireZeroBasedMode(budgetId: string): void {
		const row = this.db
			.select({ mode: budget.mode })
			.from(budget)
			.where(eq(budget.id, budgetId))
			.get();
		if (!row) {
			throw Response.json({ error: "Budget not found" }, { status: 404 });
		}
		if (row.mode !== "zero_based") {
			throw Response.json(
				{ error: "Targets are only available in Zero-Based Mode" },
				{ status: 422 },
			);
		}
	}

	private verifyCategory(budgetId: string, categoryId: string): void {
		const row = this.db
			.select({ id: category.id })
			.from(category)
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.where(
				and(eq(category.id, categoryId), eq(categoryGroup.budgetId, budgetId)),
			)
			.get();
		if (!row)
			throw Response.json({ error: "Category not found" }, { status: 404 });
	}
}

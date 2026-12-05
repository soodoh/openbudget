import { and, eq, sql } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "../../db/schema";
import {
	budget,
	budgetMember,
	category,
	categoryGroup,
	financialAccount,
	target,
	transaction,
} from "../../db/schema";
import { getBudgetTemplate } from "../budget-templates";
import type { BudgetTemplateId, FreshStartInput } from "../contracts/budget";
import {
	type BudgetMode,
	type BudgetRole,
	isValidBudgetMode,
	isValidMonth,
	isValidTimezone,
} from "../contracts/common";
import { isSupportedCurrency } from "../currency";
import { generateId } from "../id";

type Db = BunSQLiteDatabase<typeof schema>;

export class BudgetServiceError extends Error {
	constructor(
		message: string,
		readonly status: 400 | 403 | 422,
	) {
		super(message);
	}
}

function insertBudget(
	db: Pick<Db, "insert">,
	userId: string,
	input: {
		name: string;
		currency: string;
		mode: BudgetMode;
		timezone: string;
	},
) {
	const created = db
		.insert(budget)
		.values({
			id: generateId(),
			name: input.name,
			currency: input.currency,
			mode: input.mode,
			timezone: input.timezone,
			createdBy: userId,
		})
		.returning()
		.get();
	db.insert(budgetMember)
		.values({ id: generateId(), budgetId: created.id, userId, role: "owner" })
		.run();
	return created;
}

export class BudgetService {
	constructor(private db: Db) {}

	create(
		userId: string,
		input: {
			name: string;
			currency?: string;
			template?: BudgetTemplateId;
			mode?: BudgetMode;
			timezone?: string;
		},
	): typeof budget.$inferSelect {
		const currency = input.currency === undefined ? "USD" : input.currency;
		if (!isSupportedCurrency(currency))
			throw new BudgetServiceError("Unsupported currency", 400);
		const template = input.template === undefined ? "blank" : input.template;
		if (template !== "blank" && template !== "standard") {
			throw new BudgetServiceError("Unknown budget template", 400);
		}
		const mode = input.mode === undefined ? "zero_based" : input.mode;
		if (!isValidBudgetMode(mode)) {
			throw new BudgetServiceError("Invalid budget mode", 400);
		}
		const timezone = input.timezone === undefined ? "UTC" : input.timezone;
		if (!isValidTimezone(timezone)) {
			throw new BudgetServiceError("Invalid timezone", 400);
		}
		return this.db.transaction((tx) => {
			const created = insertBudget(tx, userId, {
				name: input.name,
				currency,
				mode,
				timezone,
			});
			getBudgetTemplate(mode, template).forEach((group, sortOrder) => {
				const groupId = generateId();
				tx.insert(categoryGroup)
					.values({
						id: groupId,
						budgetId: created.id,
						name: group.name,
						kind: group.kind,
						sortOrder,
					})
					.run();
				if (group.categories.length > 0) {
					tx.insert(category)
						.values(
							group.categories.map((name, sortOrder) => ({
								id: generateId(),
								groupId,
								name,
								sortOrder,
							})),
						)
						.run();
				}
			});
			return created;
		});
	}

	listForUser(
		userId: string,
	): Array<typeof budget.$inferSelect & { role: string }> {
		return this.db
			.select({
				id: budget.id,
				name: budget.name,
				currency: budget.currency,
				mode: budget.mode,
				timezone: budget.timezone,
				createdBy: budget.createdBy,
				createdAt: budget.createdAt,
				updatedAt: budget.updatedAt,
				role: budgetMember.role,
			})
			.from(budget)
			.innerJoin(
				budgetMember,
				and(
					eq(budgetMember.budgetId, budget.id),
					eq(budgetMember.userId, userId),
				),
			)
			.all();
	}

	getById(budgetId: string): typeof budget.$inferSelect | undefined {
		return this.db.select().from(budget).where(eq(budget.id, budgetId)).get();
	}

	update(
		budgetId: string,
		input: {
			name?: string;
			currency?: string;
			timezone?: string;
			mode?: unknown;
		},
		actorRole: BudgetRole = "owner",
	): void {
		if (input.mode !== undefined) {
			throw new BudgetServiceError(
				"Budget mode cannot be changed after creation. Use Fresh Start to switch modes.",
				422,
			);
		}
		if (actorRole === "viewer") {
			throw new BudgetServiceError("Forbidden", 403);
		}
		if (input.timezone !== undefined && actorRole !== "owner") {
			throw new BudgetServiceError(
				"Only budget owners can change the budget timezone",
				403,
			);
		}
		if (input.currency !== undefined && !isSupportedCurrency(input.currency)) {
			throw new BudgetServiceError("Unsupported currency", 400);
		}
		if (input.timezone !== undefined && !isValidTimezone(input.timezone)) {
			throw new BudgetServiceError("Invalid timezone", 400);
		}
		const changes: Partial<typeof budget.$inferInsert> = {};
		if (input.name !== undefined) changes.name = input.name;
		if (input.currency !== undefined) changes.currency = input.currency;
		if (input.timezone !== undefined) changes.timezone = input.timezone;
		if (Object.keys(changes).length === 0) return;
		this.db.update(budget).set(changes).where(eq(budget.id, budgetId)).run();
	}

	delete(budgetId: string): void {
		this.db.delete(budget).where(eq(budget.id, budgetId)).run();
	}

	freshStart(
		userId: string,
		sourceBudgetId: string,
		{ name, month }: FreshStartInput,
	): typeof budget.$inferSelect {
		if (!isValidMonth(month))
			throw new BudgetServiceError("Invalid start month", 400);
		return this.db.transaction((tx) => {
			const source = tx
				.select({
					currency: budget.currency,
					mode: budget.mode,
					timezone: budget.timezone,
				})
				.from(budget)
				.innerJoin(
					budgetMember,
					and(
						eq(budget.id, budgetMember.budgetId),
						eq(budgetMember.userId, userId),
						eq(budgetMember.role, "owner"),
					),
				)
				.where(eq(budget.id, sourceBudgetId))
				.get();
			if (!source) throw new BudgetServiceError("Forbidden", 403);

			const created = insertBudget(tx, userId, {
				name,
				currency: source.currency,
				mode: source.mode,
				timezone: source.timezone,
			});
			const accountIds = new Map<string, string>();
			const accounts = tx
				.select({
					account: financialAccount,
					balance: sql<number>`coalesce(sum(${transaction.amount}), 0)`,
				})
				.from(financialAccount)
				.leftJoin(transaction, eq(transaction.accountId, financialAccount.id))
				.where(
					and(
						eq(financialAccount.budgetId, sourceBudgetId),
						eq(financialAccount.closed, false),
					),
				)
				.groupBy(financialAccount.id)
				.all();
			for (const { account, balance } of accounts) {
				const id = generateId();
				accountIds.set(account.id, id);
				tx.insert(financialAccount)
					.values({
						id,
						budgetId: created.id,
						name: account.name,
						type: account.type,
						onBudget: account.onBudget,
						sortOrder: account.sortOrder,
					})
					.run();
				if (balance !== 0) {
					tx.insert(transaction)
						.values({
							id: generateId(),
							accountId: id,
							amount: balance,
							date: `${month}-01`,
							entryKind: "opening",
							cleared: true,
						})
						.run();
				}
			}

			const groupIds = new Map<string, string>();
			const groups = tx
				.select()
				.from(categoryGroup)
				.where(eq(categoryGroup.budgetId, sourceBudgetId))
				.all();
			for (const group of groups) {
				const id = generateId();
				groupIds.set(group.id, id);
				tx.insert(categoryGroup)
					.values({
						id,
						budgetId: created.id,
						name: group.name,
						kind: group.kind,
						sortOrder: group.sortOrder,
						isHidden: group.isHidden,
					})
					.run();
			}

			const categories = tx
				.select({ category, target })
				.from(category)
				.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
				.leftJoin(target, eq(target.categoryId, category.id))
				.where(eq(categoryGroup.budgetId, sourceBudgetId))
				.all();
			for (const { category: cat, target: goal } of categories) {
				const id = generateId();
				// biome-ignore lint/style/noNonNullAssertion: every source group was copied above
				const groupId = groupIds.get(cat.groupId)!;
				tx.insert(category)
					.values({
						id,
						groupId,
						name: cat.name,
						sortOrder: cat.sortOrder,
						isHidden: cat.isHidden,
						notes: cat.notes,
						linkedAccountId: cat.linkedAccountId
							? (accountIds.get(cat.linkedAccountId) ?? null)
							: null,
					})
					.run();
				if (goal) {
					tx.insert(target)
						.values({
							id: generateId(),
							categoryId: id,
							type: goal.type,
							amount: goal.amount,
							targetDate: goal.targetDate,
							monthlyContribution: goal.monthlyContribution,
						})
						.run();
				}
			}
			return created;
		});
	}
}

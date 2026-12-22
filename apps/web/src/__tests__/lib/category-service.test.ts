import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import { CategoryService } from "@/lib/services/category-service";
import { MemberService } from "@/lib/services/member-service";
import { TagService } from "@/lib/services/tag-service";
import { TransactionRuleApplyService } from "@/lib/services/transaction-rule-apply-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { ruleMatchesFilter } from "@/lib/transaction-rule-summary";
import { createTestDb } from "../test-utils";

describe("CategoryService", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let service: CategoryService;
	let budgetId: string;
	let accountId: string;

	beforeEach(() => {
		db = createTestDb();
		service = new CategoryService(db);

		// Seed test user, budget, and account (required by FKs)
		const userId = generateId();
		budgetId = generateId();
		accountId = generateId();
		const now = new Date();

		db.insert(schema.user)
			.values({
				id: userId,
				name: "Test User",
				email: "test@example.com",
				emailVerified: false,
				createdAt: now,
				updatedAt: now,
			})
			.run();

		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: "Test Budget",
				currency: "USD",
				createdBy: userId,
				createdAt: now,
				updatedAt: now,
			})
			.run();

		db.insert(schema.financialAccount)
			.values({
				id: accountId,
				budgetId,
				name: "Checking",
				type: "checking",
				onBudget: true,
				createdAt: now,
				updatedAt: now,
			})
			.run();
	});

	it("creates a group with auto-incrementing sortOrder", () => {
		const g1 = service.createGroup(budgetId, { name: "Housing" });
		const g2 = service.createGroup(budgetId, { name: "Food" });
		expect(g1.sortOrder).toBe(0);
		expect(g2.sortOrder).toBe(1);
	});

	it("creates a category within a group with auto-incrementing sortOrder", () => {
		const group = service.createGroup(budgetId, { name: "Housing" });
		const c1 = service.createCategory(budgetId, group.id, { name: "Rent" });
		const c2 = service.createCategory(budgetId, group.id, {
			name: "Utilities",
		});
		expect(c1.sortOrder).toBe(0);
		expect(c2.sortOrder).toBe(1);
		expect(c1.groupId).toBe(group.id);
	});

	it("renames a group", () => {
		const group = service.createGroup(budgetId, { name: "Old Name" });
		service.renameGroup(budgetId, group.id, "New Name");
		const updated = db
			.select()
			.from(schema.categoryGroup)
			.where(eq(schema.categoryGroup.id, group.id))
			.get();
		expect(updated?.name).toBe("New Name");
	});

	it("renames a category", () => {
		const group = service.createGroup(budgetId, { name: "Housing" });
		const cat = service.createCategory(budgetId, group.id, { name: "Old" });
		service.renameCategory(budgetId, cat.id, "New");
		const updated = db
			.select()
			.from(schema.category)
			.where(eq(schema.category.id, cat.id))
			.get();
		expect(updated?.name).toBe("New");
	});

	it("deletes a group and cascades to categories, monthly budgets, and SET NULLs transactions", () => {
		const group = service.createGroup(budgetId, { name: "Housing" });
		const cat = service.createCategory(budgetId, group.id, { name: "Rent" });

		db.insert(schema.monthlyBudget)
			.values({
				id: generateId(),
				categoryId: cat.id,
				month: "2026-03",
				assigned: 180000,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();

		const txnId = generateId();
		db.insert(schema.transaction)
			.values({
				id: txnId,
				accountId,
				date: "2026-03-15",
				amount: -180000,
				categoryId: cat.id,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();

		const splitTxnId = generateId();
		db.insert(schema.transaction)
			.values({
				id: splitTxnId,
				accountId,
				date: "2026-03-15",
				amount: -10000,
				categoryId: null,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();

		const splitId = generateId();
		db.insert(schema.transactionSplit)
			.values({
				id: splitId,
				transactionId: splitTxnId,
				categoryId: cat.id,
				amount: -10000,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();

		service.deleteGroup(budgetId, group.id);

		const groups = db
			.select()
			.from(schema.categoryGroup)
			.where(eq(schema.categoryGroup.id, group.id))
			.all();
		expect(groups).toHaveLength(0);

		const categories = db
			.select()
			.from(schema.category)
			.where(eq(schema.category.groupId, group.id))
			.all();
		expect(categories).toHaveLength(0);

		const budgets = db
			.select()
			.from(schema.monthlyBudget)
			.where(eq(schema.monthlyBudget.categoryId, cat.id))
			.all();
		expect(budgets).toHaveLength(0);

		const txn = db
			.select()
			.from(schema.transaction)
			.where(eq(schema.transaction.id, txnId))
			.get();
		expect(txn).toBeDefined();
		expect(txn?.categoryId).toBeNull();

		const split = db
			.select()
			.from(schema.transactionSplit)
			.where(eq(schema.transactionSplit.id, splitId))
			.get();
		expect(split).toBeDefined();
		expect(split?.categoryId).toBeNull();
	});

	it("deletes a category and cascades to monthly budgets, SET NULLs transactions", () => {
		const group = service.createGroup(budgetId, { name: "Housing" });
		const cat = service.createCategory(budgetId, group.id, { name: "Rent" });

		db.insert(schema.monthlyBudget)
			.values({
				id: generateId(),
				categoryId: cat.id,
				month: "2026-03",
				assigned: 180000,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();

		const txnId = generateId();
		db.insert(schema.transaction)
			.values({
				id: txnId,
				accountId,
				date: "2026-03-15",
				amount: -180000,
				categoryId: cat.id,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();

		service.deleteCategory(budgetId, cat.id);

		const categories = db
			.select()
			.from(schema.category)
			.where(eq(schema.category.id, cat.id))
			.all();
		expect(categories).toHaveLength(0);

		const budgets = db
			.select()
			.from(schema.monthlyBudget)
			.where(eq(schema.monthlyBudget.categoryId, cat.id))
			.all();
		expect(budgets).toHaveLength(0);

		const txn = db
			.select()
			.from(schema.transaction)
			.where(eq(schema.transaction.id, txnId))
			.get();
		expect(txn).toBeDefined();
		expect(txn?.categoryId).toBeNull();
	});

	it("reorders groups", () => {
		const g1 = service.createGroup(budgetId, { name: "A" });
		const g2 = service.createGroup(budgetId, { name: "B" });
		const g3 = service.createGroup(budgetId, { name: "C" });
		service.reorderGroups(budgetId, [g3.id, g1.id, g2.id]);
		const groups = service.listGroupsWithCategories(budgetId);
		expect(groups.map((g) => g.name)).toEqual(["C", "A", "B"]);
	});

	it("reorders categories within a group", () => {
		const group = service.createGroup(budgetId, { name: "Housing" });
		const c1 = service.createCategory(budgetId, group.id, { name: "Rent" });
		const c2 = service.createCategory(budgetId, group.id, {
			name: "Utilities",
		});
		const c3 = service.createCategory(budgetId, group.id, {
			name: "Insurance",
		});
		service.reorderCategories(budgetId, group.id, [c3.id, c1.id, c2.id]);
		const result = service.listGroupsWithCategories(budgetId);
		expect(result[0].categories.map((c) => c.name)).toEqual([
			"Insurance",
			"Rent",
			"Utilities",
		]);
	});

	it("moves a category to a different group", () => {
		const g1 = service.createGroup(budgetId, { name: "Housing" });
		const g2 = service.createGroup(budgetId, { name: "Food" });
		const cat = service.createCategory(budgetId, g1.id, { name: "Rent" });
		service.moveCategory(budgetId, cat.id, g2.id, 0);
		const updated = db
			.select()
			.from(schema.category)
			.where(eq(schema.category.id, cat.id))
			.get();
		expect(updated?.groupId).toBe(g2.id);
		expect(updated?.sortOrder).toBe(0);
	});

	it("toggles group hidden", () => {
		const group = service.createGroup(budgetId, { name: "Housing" });
		expect(group.isHidden).toBe(false);
		service.toggleGroupHidden(budgetId, group.id);
		const toggled = db
			.select()
			.from(schema.categoryGroup)
			.where(eq(schema.categoryGroup.id, group.id))
			.get();
		expect(toggled?.isHidden).toBe(true);
		service.toggleGroupHidden(budgetId, group.id);
		const unToggled = db
			.select()
			.from(schema.categoryGroup)
			.where(eq(schema.categoryGroup.id, group.id))
			.get();
		expect(unToggled?.isHidden).toBe(false);
	});

	it("toggles category hidden", () => {
		const group = service.createGroup(budgetId, { name: "Housing" });
		const cat = service.createCategory(budgetId, group.id, { name: "Rent" });
		expect(cat.isHidden).toBe(false);
		service.toggleCategoryHidden(budgetId, cat.id);
		const toggled = db
			.select()
			.from(schema.category)
			.where(eq(schema.category.id, cat.id))
			.get();
		expect(toggled?.isHidden).toBe(true);
	});

	it("lists groups with categories in correct nesting and order", () => {
		const g1 = service.createGroup(budgetId, { name: "Housing" });
		const g2 = service.createGroup(budgetId, { name: "Food" });
		service.createCategory(budgetId, g1.id, { name: "Rent" });
		service.createCategory(budgetId, g1.id, { name: "Utilities" });
		service.createCategory(budgetId, g2.id, { name: "Groceries" });
		const result = service.listGroupsWithCategories(budgetId);
		expect(result).toHaveLength(2);
		expect(result[0].name).toBe("Housing");
		expect(result[0].categories).toHaveLength(2);
		expect(result[0].categories[0].name).toBe("Rent");
		expect(result[1].name).toBe("Food");
		expect(result[1].categories).toHaveLength(1);
	});

	it("renormalizes both groups after a move, and supports moves within the same group", () => {
		const source = service.createGroup(budgetId, { name: "Source" });
		const target = service.createGroup(budgetId, { name: "Target" });
		const first = service.createCategory(budgetId, source.id, { name: "A" });
		const moved = service.createCategory(budgetId, source.id, {
			name: "Moved",
		});
		const third = service.createCategory(budgetId, source.id, { name: "B" });
		const other = service.createCategory(budgetId, target.id, { name: "C" });
		db.update(schema.category)
			.set({ sortOrder: 10 })
			.where(eq(schema.category.id, third.id))
			.run();
		db.update(schema.category)
			.set({ sortOrder: 8 })
			.where(eq(schema.category.id, other.id))
			.run();
		const orders = () =>
			service
				.listGroupsWithCategories(budgetId)
				.map(({ categories }) =>
					categories.map(({ id, sortOrder }) => [id, sortOrder]),
				);
		service.moveCategory(budgetId, moved.id, target.id, 0);
		expect(orders()).toEqual([
			[
				[first.id, 0],
				[third.id, 1],
			],
			[
				[moved.id, 0],
				[other.id, 1],
			],
		]);
		service.moveCategory(budgetId, moved.id, target.id, 1);
		expect(orders()).toEqual([
			[
				[first.id, 0],
				[third.id, 1],
			],
			[
				[other.id, 0],
				[moved.id, 1],
			],
		]);
	});

	it("rejects cross-budget changes to groups, categories, reorder lists, and move destinations", () => {
		const creator = db
			.select({ createdBy: schema.budget.createdBy })
			.from(schema.budget)
			.get();
		if (!creator) throw new Error("Missing test budget");
		const otherBudget = "other-budget";
		db.insert(schema.budget)
			.values({ id: otherBudget, name: "Other", createdBy: creator.createdBy })
			.run();
		const localGroup = service.createGroup(budgetId, { name: "Local" });
		const local = service.createCategory(budgetId, localGroup.id, {
			name: "Local category",
		});
		const group = service.createGroup(otherBudget, { name: "Other" });
		const foreign = service.createCategory(otherBudget, group.id, {
			name: "Foreign category",
		});
		const before = service.listGroupsWithCategories(otherBudget);
		const notFound = expect.objectContaining({ status: 404 });
		expect(() =>
			service.createCategory(budgetId, group.id, { name: "Injected" }),
		).toThrow(notFound);
		expect(() => service.renameGroup(budgetId, group.id, "Changed")).toThrow(
			notFound,
		);
		expect(() => service.toggleGroupHidden(budgetId, group.id)).toThrow(
			notFound,
		);
		expect(() => service.deleteGroup(budgetId, group.id)).toThrow(notFound);
		expect(() =>
			service.renameCategory(budgetId, foreign.id, "Changed"),
		).toThrow(notFound);
		expect(() =>
			service.updateCategoryNotes(budgetId, foreign.id, "Changed"),
		).toThrow(notFound);
		expect(() => service.toggleCategoryHidden(budgetId, foreign.id)).toThrow(
			notFound,
		);
		expect(() => service.deleteCategory(budgetId, foreign.id)).toThrow(
			notFound,
		);
		expect(() =>
			service.deleteCategory(budgetId, local.id, foreign.id),
		).toThrow(notFound);
		expect(() =>
			service.moveCategory(budgetId, foreign.id, localGroup.id, 0),
		).toThrow(notFound);
		expect(() => service.moveCategory(budgetId, local.id, group.id, 0)).toThrow(
			notFound,
		);
		expect(() =>
			service.reorderCategories(budgetId, group.id, [foreign.id]),
		).toThrow(notFound);
		expect(() =>
			service.reorderGroups(budgetId, [localGroup.id, group.id]),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(() =>
			service.reorderCategories(budgetId, localGroup.id, [
				local.id,
				foreign.id,
			]),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(service.listGroupsWithCategories(otherBudget)).toEqual(before);
		expect(service.listGroupsWithCategories(budgetId)[0].categories).toEqual([
			local,
		]);
	});

	it("sets and clears category notes and accepts explicit hidden values", () => {
		const group = service.createGroup(budgetId, { name: "Housing" });
		const cat = service.createCategory(budgetId, group.id, { name: "Rent" });
		service.updateCategoryNotes(budgetId, cat.id, "Due on the first");
		expect(
			service.listGroupsWithCategories(budgetId)[0].categories[0].notes,
		).toBe("Due on the first");
		service.updateGroup(budgetId, group.id, { name: "Bills", isHidden: true });
		service.updateCategory(budgetId, cat.id, {
			name: "Mortgage",
			notes: null,
			isHidden: true,
		});
		expect(service.listGroupsWithCategories(budgetId)[0]).toMatchObject({
			name: "Bills",
			isHidden: true,
			categories: [{ name: "Mortgage", notes: null, isHidden: true }],
		});
	});

	it("reassigns transactions, splits, and schedules before deleting a category", () => {
		const group = service.createGroup(budgetId, { name: "Budget" });
		const from = service.createCategory(budgetId, group.id, { name: "From" });
		const to = service.createCategory(budgetId, group.id, { name: "To" });
		db.insert(schema.transaction)
			.values({
				id: "txn",
				accountId,
				date: "2026-03-01",
				amount: -1000,
				categoryId: from.id,
			})
			.run();
		db.insert(schema.transactionSplit)
			.values({
				id: "split",
				transactionId: "txn",
				categoryId: from.id,
				amount: -1000,
			})
			.run();
		db.insert(schema.scheduledTransaction)
			.values({
				id: "schedule",
				accountId,
				categoryId: from.id,
				amount: -1000,
				frequency: "monthly",
				nextDate: "2026-04-01",
			})
			.run();
		expect(() => service.deleteCategory(budgetId, from.id, from.id)).toThrow(
			expect.objectContaining({ status: 400 }),
		);
		service.deleteCategory(budgetId, from.id, to.id);
		expect(
			db
				.select()
				.from(schema.category)
				.all()
				.map(({ id }) => id),
		).toEqual([to.id]);
		expect(db.select().from(schema.transaction).get()?.categoryId).toBe(to.id);
		expect(db.select().from(schema.transactionSplit).get()?.categoryId).toBe(
			to.id,
		);
		expect(
			db.select().from(schema.scheduledTransaction).get()?.categoryId,
		).toBe(to.id);
	});

	describe("Budget Mode cross-mode guards", () => {
		let forecastBudgetId: string;
		let forecastCardId: string;
		let zbCardId: string;

		beforeEach(() => {
			const creator = db
				.select({ createdBy: schema.budget.createdBy })
				.from(schema.budget)
				.where(eq(schema.budget.id, budgetId))
				.get();
			if (!creator) throw new Error("Missing test budget");
			forecastBudgetId = generateId();
			forecastCardId = generateId();
			zbCardId = generateId();
			const now = new Date();

			db.insert(schema.budget)
				.values({
					id: forecastBudgetId,
					name: "Forecast Budget",
					currency: "USD",
					mode: "forecast",
					createdBy: creator.createdBy,
					createdAt: now,
					updatedAt: now,
				})
				.run();

			db.insert(schema.financialAccount)
				.values([
					{
						id: zbCardId,
						budgetId,
						name: "ZB Visa",
						type: "credit_card",
						onBudget: true,
						createdAt: now,
						updatedAt: now,
					},
					{
						id: forecastCardId,
						budgetId: forecastBudgetId,
						name: "Forecast Visa",
						type: "credit_card",
						onBudget: true,
						createdAt: now,
						updatedAt: now,
					},
				])
				.run();
		});

		it("rejects income Category Groups in Zero-Based Mode with 422 and persists kind for allowed groups", () => {
			expect(() =>
				service.createGroup(budgetId, { name: "Income", kind: "income" }),
			).toThrow(expect.objectContaining({ status: 422 }));

			const expense = service.createGroup(budgetId, {
				name: "Bills",
				kind: "expense",
			});
			const ccPayment = service.createGroup(budgetId, {
				name: "Credit Card Payments",
				kind: "cc_payment",
			});
			expect(expense.kind).toBe("expense");
			expect(ccPayment.kind).toBe("cc_payment");
			expect(
				service
					.listGroupsWithCategories(budgetId)
					.map(({ name, kind }) => ({ name, kind })),
			).toEqual([
				{ name: "Bills", kind: "expense" },
				{ name: "Credit Card Payments", kind: "cc_payment" },
			]);
		});

		it("allows income and expense Category Groups in Forecast Mode and rejects cc_payment with 422", () => {
			const income = service.createGroup(forecastBudgetId, {
				name: "Income",
				kind: "income",
			});
			const expense = service.createGroup(forecastBudgetId, {
				name: "Bills",
				kind: "expense",
			});
			expect(income.kind).toBe("income");
			expect(expense.kind).toBe("expense");

			expect(() =>
				service.createGroup(forecastBudgetId, {
					name: "Credit Card Payments",
					kind: "cc_payment",
				}),
			).toThrow(expect.objectContaining({ status: 422 }));

			expect(
				service
					.listGroupsWithCategories(forecastBudgetId)
					.map(({ name, kind }) => ({ name, kind })),
			).toEqual([
				{ name: "Income", kind: "income" },
				{ name: "Bills", kind: "expense" },
			]);
		});

		it("rejects linking a Category to an account in Forecast Mode with 422 and enforces cc_payment group for linked categories in Zero-Based Mode", () => {
			const forecastExpense = service.createGroup(forecastBudgetId, {
				name: "Bills",
				kind: "expense",
			});
			expect(() =>
				service.createCategory(forecastBudgetId, forecastExpense.id, {
					name: "Forecast Visa",
					linkedAccountId: forecastCardId,
				}),
			).toThrow(expect.objectContaining({ status: 422 }));

			const forecastCat = service.createCategory(
				forecastBudgetId,
				forecastExpense.id,
				{ name: "Utilities" },
			);
			expect(() =>
				service.updateCategory(forecastBudgetId, forecastCat.id, {
					linkedAccountId: forecastCardId,
				}),
			).toThrow(expect.objectContaining({ status: 422 }));

			const zbExpense = service.createGroup(budgetId, {
				name: "Bills",
				kind: "expense",
			});
			const zbCcPayment = service.createGroup(budgetId, {
				name: "Credit Card Payments",
				kind: "cc_payment",
			});
			expect(() =>
				service.createCategory(budgetId, zbExpense.id, {
					name: "ZB Visa",
					linkedAccountId: zbCardId,
				}),
			).toThrow(expect.objectContaining({ status: 422 }));

			const linked = service.createCategory(budgetId, zbCcPayment.id, {
				name: "ZB Visa",
				linkedAccountId: zbCardId,
			});
			expect(linked.linkedAccountId).toBe(zbCardId);
		});

		it("rejects moving Categories across incompatible Category Group kinds with 422", () => {
			const forecastIncomeA = service.createGroup(forecastBudgetId, {
				name: "Income A",
				kind: "income",
			});
			const forecastIncomeB = service.createGroup(forecastBudgetId, {
				name: "Income B",
				kind: "income",
			});
			const forecastExpense = service.createGroup(forecastBudgetId, {
				name: "Expenses",
				kind: "expense",
			});
			const paycheck = service.createCategory(
				forecastBudgetId,
				forecastIncomeA.id,
				{ name: "Paycheck" },
			);
			const rent = service.createCategory(
				forecastBudgetId,
				forecastExpense.id,
				{ name: "Rent" },
			);

			expect(() =>
				service.moveCategory(
					forecastBudgetId,
					paycheck.id,
					forecastExpense.id,
					0,
				),
			).toThrow(expect.objectContaining({ status: 422 }));
			expect(() =>
				service.moveCategory(forecastBudgetId, rent.id, forecastIncomeA.id, 0),
			).toThrow(expect.objectContaining({ status: 422 }));

			service.moveCategory(
				forecastBudgetId,
				paycheck.id,
				forecastIncomeB.id,
				0,
			);
			expect(
				service
					.listGroupsWithCategories(forecastBudgetId)
					.find((g) => g.id === forecastIncomeB.id)
					?.categories.map((c) => c.id),
			).toEqual([paycheck.id]);

			const zbExpense = service.createGroup(budgetId, {
				name: "Bills",
				kind: "expense",
			});
			const zbCcPayment = service.createGroup(budgetId, {
				name: "Credit Card Payments",
				kind: "cc_payment",
			});
			const groceries = service.createCategory(budgetId, zbExpense.id, {
				name: "Groceries",
			});
			const cardPayment = service.createCategory(budgetId, zbCcPayment.id, {
				name: "ZB Visa",
				linkedAccountId: zbCardId,
			});

			expect(() =>
				service.moveCategory(budgetId, groceries.id, zbCcPayment.id, 0),
			).toThrow(expect.objectContaining({ status: 422 }));
			expect(() =>
				service.moveCategory(budgetId, cardPayment.id, zbExpense.id, 0),
			).toThrow(expect.objectContaining({ status: 422 }));
		});
	});

	describe("Transaction Rule warnings on delete", () => {
		afterEach(() => {
			vi.useRealTimers();
		});

		function seedEditorMember(name = "Alex") {
			const budgetRow = db
				.select({ createdBy: schema.budget.createdBy })
				.from(schema.budget)
				.where(eq(schema.budget.id, budgetId))
				.get();
			db.insert(schema.budgetMember)
				.values({
					id: generateId(),
					budgetId,
					userId: budgetRow?.createdBy ?? "",
					role: "owner",
				})
				.run();
			const userId = generateId();
			const email = `${name.toLowerCase()}@example.com`;
			db.insert(schema.user)
				.values({
					id: userId,
					name,
					email,
					emailVerified: false,
				})
				.run();
			const members = new MemberService(db);
			const member = members.addByEmail(budgetId, {
				email,
				role: "editor",
			});
			return { members, member, userId };
		}

		it("repoints categoryIds criteria (deduplicated), setCategory, and Auto-Split lines on reassigned Category delete without flagging or touching unrelated rules", () => {
			vi.useFakeTimers({ toFake: ["Date"] });
			vi.setSystemTime(new Date("2025-01-01T00:00:00.000Z"));

			const {
				members,
				member: alex,
				userId: alexId,
			} = seedEditorMember("Alex");

			const rules = new TransactionRuleService(db);
			const group = service.createGroup(budgetId, { name: "Everyday" });
			const groceries = service.createCategory(budgetId, group.id, {
				name: "Groceries",
			});
			const dining = service.createCategory(budgetId, group.id, {
				name: "Dining",
			});
			const coffee = service.createCategory(budgetId, group.id, {
				name: "Coffee",
			});

			// Worked example Rule A: IF Category is [Groceries, Dining], THEN Set Category Dining
			const ruleA = rules.create(
				budgetId,
				{
					name: "Rule A",
					conditions: [
						{
							field: "category",
							operator: "is",
							categoryIds: [groceries.id, dining.id],
						},
					],
					actions: {
						classification: { type: "setCategory", categoryId: dining.id },
					},
				},
				"owner",
			);
			// Worked example Rule B: IF Category is [Groceries, Coffee], THEN Set Category Groceries
			const ruleB = rules.create(
				budgetId,
				{
					name: "Rule B",
					conditions: [
						{
							field: "category",
							operator: "is",
							categoryIds: [groceries.id, coffee.id],
						},
					],
					actions: {
						classification: { type: "setCategory", categoryId: groceries.id },
					},
				},
				"owner",
			);
			// Auto-Split + is_not rule with an unrelated pre-existing warning
			const splitWithExistingWarning = rules.create(
				budgetId,
				{
					name: "Split with warning",
					conditions: [
						{
							field: "category",
							operator: "is_not",
							categoryIds: [coffee.id, groceries.id, dining.id],
						},
					],
					actions: {
						classification: {
							type: "autoSplit",
							mode: "percent",
							lines: [
								{
									categoryId: groceries.id,
									share: { type: "percent", basisPoints: 6000 },
								},
								{
									categoryId: coffee.id,
									share: { type: "percent", basisPoints: 4000 },
								},
							],
						},
						setReviewStatus: { status: "needs_review", reviewerId: alexId },
					},
				},
				"owner",
			);
			const unrelatedRule = rules.create(
				budgetId,
				{
					name: "Coffee only",
					conditions: [
						{ field: "category", operator: "is", categoryIds: [coffee.id] },
					],
					actions: {
						classification: { type: "setCategory", categoryId: dining.id },
					},
				},
				"owner",
			);

			members.remove(budgetId, alex.id);
			const beforeDelete = rules.list(budgetId);
			vi.setSystemTime(new Date("2025-06-01T00:00:00.000Z"));

			// Rejected reassignments (to self or missing Category) change nothing.
			expect(() =>
				service.deleteCategory(budgetId, groceries.id, groceries.id),
			).toThrow(expect.objectContaining({ status: 400 }));
			expect(() =>
				service.deleteCategory(budgetId, groceries.id, "missing-category"),
			).toThrow(expect.objectContaining({ status: 404 }));
			expect(rules.list(budgetId)).toEqual(beforeDelete);

			service.deleteCategory(budgetId, groceries.id, dining.id);

			const byId = new Map(rules.list(budgetId).map((rule) => [rule.id, rule]));
			expect(byId.get(ruleA.id)).toMatchObject({
				enabled: true,
				hasWarning: false,
				warningMessage: null,
				conditions: [
					{
						field: "category",
						enabled: true,
						operator: "is",
						categoryIds: [dining.id],
					},
				],
				actions: {
					classification: { type: "setCategory", categoryId: dining.id },
				},
			});
			expect(byId.get(ruleB.id)).toMatchObject({
				enabled: true,
				hasWarning: false,
				warningMessage: null,
				conditions: [
					{
						field: "category",
						enabled: true,
						operator: "is",
						categoryIds: [dining.id, coffee.id],
					},
				],
				actions: {
					classification: { type: "setCategory", categoryId: dining.id },
				},
			});
			expect(byId.get(splitWithExistingWarning.id)).toMatchObject({
				enabled: true,
				hasWarning: true,
				warningMessage: 'Member "Alex" was removed from this Budget.',
				conditions: [
					{
						field: "category",
						enabled: true,
						operator: "is_not",
						categoryIds: [coffee.id, dining.id],
					},
				],
				actions: {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							expect.objectContaining({ categoryId: dining.id }),
							expect.objectContaining({ categoryId: coffee.id }),
						],
					},
				},
			});
			expect(byId.get(unrelatedRule.id)).toEqual(unrelatedRule);
		});

		it("safe-prunes lossless Category criteria on un-reassigned delete while flagging non-lossless slots and clearing on save", () => {
			vi.useFakeTimers({ toFake: ["Date"] });
			vi.setSystemTime(new Date("2025-01-01T00:00:00.000Z"));

			const {
				members,
				member: alex,
				userId: alexId,
			} = seedEditorMember("Alex");

			const rules = new TransactionRuleService(db);
			const group = service.createGroup(budgetId, { name: "Everyday" });
			const groceries = service.createCategory(budgetId, group.id, {
				name: "Groceries",
			});
			const dining = service.createCategory(budgetId, group.id, {
				name: "Dining Out",
			});
			const household = service.createCategory(budgetId, group.id, {
				name: "Household",
			});

			const setCategoryRule = rules.create(
				budgetId,
				{
					name: "Market",
					conditions: [{ field: "memo", operator: "contains", value: "MKT" }],
					actions: {
						classification: { type: "setCategory", categoryId: groceries.id },
					},
				},
				"owner",
			);
			const losslessCriterionRule = rules.create(
				budgetId,
				{
					name: "Groceries or household",
					conditions: [
						{
							field: "category",
							operator: "is",
							categoryIds: [groceries.id, household.id],
						},
					],
					actions: { setHidden: true },
				},
				"owner",
			);
			const emptiedCriterionRule = rules.create(
				budgetId,
				{
					name: "Groceries only",
					conditions: [
						{
							field: "category",
							operator: "is",
							categoryIds: [groceries.id],
						},
					],
					actions: { setHidden: true },
				},
				"owner",
			);
			const mixedLosslessAndNonLosslessRule = rules.create(
				budgetId,
				{
					name: "Groceries lossless + is_not",
					conditions: [
						{
							field: "category",
							operator: "is",
							categoryIds: [groceries.id, household.id],
						},
						{
							field: "category",
							operator: "is_not",
							categoryIds: [groceries.id, dining.id],
						},
					],
					actions: {
						setReviewStatus: { status: "needs_review", reviewerId: alexId },
					},
				},
				"owner",
			);
			const splitRule = rules.create(
				budgetId,
				{
					name: "Superstore split",
					enabled: false,
					conditions: [{ field: "memo", operator: "contains", value: "SUPER" }],
					actions: {
						classification: {
							type: "autoSplit",
							mode: "percent",
							lines: [
								{
									categoryId: dining.id,
									share: { type: "percent", basisPoints: 6000 },
								},
								{
									categoryId: household.id,
									share: { type: "percent", basisPoints: 4000 },
								},
							],
						},
						setReviewStatus: { status: "needs_review", reviewerId: alexId },
					},
				},
				"owner",
			);
			const unrelatedRule = rules.create(
				budgetId,
				{
					name: "Household memo",
					conditions: [{ field: "memo", operator: "contains", value: "SOAP" }],
					actions: {
						classification: { type: "setCategory", categoryId: household.id },
					},
				},
				"owner",
			);

			members.remove(budgetId, alex.id);
			vi.setSystemTime(new Date("2025-06-01T00:00:00.000Z"));

			// Refused delete (reassigning to itself) flags nothing.
			expect(() =>
				service.deleteCategory(budgetId, groceries.id, groceries.id),
			).toThrow(expect.objectContaining({ status: 400 }));
			expect(
				rules
					.list(budgetId)
					.filter(
						(rule) =>
							rule.id !== splitRule.id &&
							rule.id !== mixedLosslessAndNonLosslessRule.id,
					)
					.every((rule) => !rule.hasWarning && rule.warningMessage === null),
			).toBe(true);

			// Delete without reassignToCategoryId silently strips lossless slots and flags non-lossless slots.
			service.deleteCategory(budgetId, groceries.id);

			// Delete without reassignToCategoryId on Auto-Split line Category appends to existing warning.
			service.deleteCategory(budgetId, dining.id);

			const listed = rules.list(budgetId);
			const byId = new Map(listed.map((rule) => [rule.id, rule]));

			expect(byId.get(losslessCriterionRule.id)).toMatchObject({
				enabled: true,
				conditions: [
					{
						field: "category",
						enabled: true,
						operator: "is",
						categoryIds: [household.id],
					},
				],
				actions: losslessCriterionRule.actions,
				hasWarning: false,
				warningMessage: null,
			});
			expect(JSON.stringify(byId.get(losslessCriterionRule.id))).not.toContain(
				groceries.id,
			);

			expect(byId.get(emptiedCriterionRule.id)).toMatchObject({
				enabled: false,
				conditions: [
					{
						field: "category",
						enabled: true,
						operator: "is",
						categoryIds: [],
					},
				],
				hasWarning: true,
				warningMessage: 'Category "Groceries" was deleted.',
			});

			expect(byId.get(mixedLosslessAndNonLosslessRule.id)).toMatchObject({
				enabled: false,
				conditions: [
					{
						field: "category",
						enabled: true,
						operator: "is",
						categoryIds: [household.id],
					},
					{
						field: "category",
						enabled: true,
						operator: "is_not",
						categoryIds: [],
					},
				],
				hasWarning: true,
				warningMessage:
					'Member "Alex" was removed from this Budget. Category "Groceries" was deleted. Category "Dining Out" was deleted.',
			});

			expect(byId.get(setCategoryRule.id)).toMatchObject({
				enabled: false,
				conditions: setCategoryRule.conditions,
				actions: { classification: { type: "unchanged" } },
				hasWarning: true,
				warningMessage: 'Category "Groceries" was deleted.',
			});

			expect(byId.get(splitRule.id)).toMatchObject({
				enabled: false,
				conditions: splitRule.conditions,
				actions: {
					setReviewStatus: { status: "needs_review", reviewerId: null },
					classification: {
						type: "autoSplit",
						lines: [
							expect.objectContaining({ categoryId: "" }),
							expect.objectContaining({ categoryId: household.id }),
						],
					},
				},
				hasWarning: true,
				warningMessage:
					'Member "Alex" was removed from this Budget. Category "Dining Out" was deleted.',
			});
			expect(byId.get(unrelatedRule.id)).toEqual(unrelatedRule);
			for (const rule of listed) {
				const serialized = JSON.stringify(rule);
				expect(serialized).not.toContain(groceries.id);
				expect(serialized).not.toContain(dining.id);
			}

			// Direct re-enable and single-rule Apply are refused until the rule is
			// fixed; metadata-only updates keep it off and flagged.
			expect(() =>
				rules.update(budgetId, setCategoryRule.id, { enabled: true }, "owner"),
			).toThrow(expect.objectContaining({ status: 422 }));
			expect(() =>
				new TransactionRuleApplyService(db).preview(
					budgetId,
					{ ruleId: setCategoryRule.id },
					"owner",
				),
			).toThrow(expect.objectContaining({ status: 422 }));
			expect(
				rules.update(
					budgetId,
					setCategoryRule.id,
					{ name: "Market (old)" },
					"owner",
				),
			).toMatchObject({ enabled: false, hasWarning: true });

			expect(
				listed
					.filter((rule) => ruleMatchesFilter(rule, "needs_attention"))
					.map((rule) => rule.id),
			).toEqual([
				setCategoryRule.id,
				emptiedCriterionRule.id,
				mixedLosslessAndNonLosslessRule.id,
				splitRule.id,
			]);

			const fixed = rules.update(
				budgetId,
				setCategoryRule.id,
				{
					enabled: true,
					actions: {
						classification: { type: "setCategory", categoryId: household.id },
					},
				},
				"owner",
			);
			expect(fixed).toMatchObject({
				enabled: true,
				hasWarning: false,
				warningMessage: null,
			});
			expect(ruleMatchesFilter(fixed, "needs_attention")).toBe(false);
		});

		it("strips all Categories in a deleted Category Group together before checking surviving is criterion IDs", () => {
			vi.useFakeTimers({ toFake: ["Date"] });
			vi.setSystemTime(new Date("2025-01-01T00:00:00.000Z"));

			const rules = new TransactionRuleService(db);
			const subscriptions = service.createGroup(budgetId, {
				name: "Subscriptions",
			});
			const streaming = service.createCategory(budgetId, subscriptions.id, {
				name: "Streaming",
			});
			const music = service.createCategory(budgetId, subscriptions.id, {
				name: "Music",
			});
			const otherGroup = service.createGroup(budgetId, { name: "Bills" });
			const internet = service.createCategory(budgetId, otherGroup.id, {
				name: "Internet",
			});

			const losslessGroupRule = rules.create(
				budgetId,
				{
					name: "Subscriptions or internet",
					conditions: [
						{
							field: "category",
							operator: "is",
							categoryIds: [streaming.id, music.id, internet.id],
						},
					],
					actions: { setHidden: true },
				},
				"owner",
			);
			const emptiedByGroupRule = rules.create(
				budgetId,
				{
					name: "Only deleted group categories",
					conditions: [
						{
							field: "category",
							operator: "is",
							categoryIds: [streaming.id, music.id],
						},
					],
					actions: { setHidden: true },
				},
				"owner",
			);
			const mixedGroupRule = rules.create(
				budgetId,
				{
					name: "Lossless streaming + setCategory music",
					conditions: [
						{
							field: "category",
							operator: "is",
							categoryIds: [streaming.id, internet.id],
						},
					],
					actions: {
						classification: { type: "setCategory", categoryId: music.id },
					},
				},
				"owner",
			);
			const bothRule = rules.create(
				budgetId,
				{
					name: "Bundle split",
					conditions: [
						{
							field: "category",
							operator: "is_not",
							categoryIds: [streaming.id],
						},
					],
					actions: {
						classification: {
							type: "autoSplit",
							mode: "percent",
							lines: [
								{
									categoryId: streaming.id,
									share: { type: "percent", basisPoints: 5000 },
								},
								{
									categoryId: music.id,
									share: { type: "percent", basisPoints: 5000 },
								},
							],
						},
					},
				},
				"owner",
			);
			const unrelatedRule = rules.create(
				budgetId,
				{
					name: "ISP",
					conditions: [{ field: "memo", operator: "contains", value: "FIBER" }],
					actions: {
						classification: { type: "setCategory", categoryId: internet.id },
					},
				},
				"owner",
			);

			vi.setSystemTime(new Date("2025-06-01T00:00:00.000Z"));
			service.deleteGroup(budgetId, subscriptions.id);

			const byId = new Map(rules.list(budgetId).map((rule) => [rule.id, rule]));
			expect(byId.get(losslessGroupRule.id)).toMatchObject({
				enabled: true,
				hasWarning: false,
				warningMessage: null,
				conditions: [
					{
						field: "category",
						enabled: true,
						operator: "is",
						categoryIds: [internet.id],
					},
				],
			});
			expect(JSON.stringify(byId.get(losslessGroupRule.id))).not.toContain(
				streaming.id,
			);
			expect(JSON.stringify(byId.get(losslessGroupRule.id))).not.toContain(
				music.id,
			);

			expect(byId.get(emptiedByGroupRule.id)).toMatchObject({
				enabled: false,
				hasWarning: true,
				warningMessage:
					'Category "Streaming" was deleted. Category "Music" was deleted.',
				conditions: [
					{
						field: "category",
						enabled: true,
						operator: "is",
						categoryIds: [],
					},
				],
			});

			expect(byId.get(mixedGroupRule.id)).toMatchObject({
				enabled: false,
				hasWarning: true,
				warningMessage: 'Category "Music" was deleted.',
				conditions: [
					{
						field: "category",
						enabled: true,
						operator: "is",
						categoryIds: [internet.id],
					},
				],
				actions: { classification: { type: "unchanged" } },
			});

			expect(byId.get(bothRule.id)).toMatchObject({
				enabled: false,
				hasWarning: true,
				warningMessage:
					'Category "Streaming" was deleted. Category "Music" was deleted.',
				conditions: [
					{
						field: "category",
						enabled: true,
						operator: "is_not",
						categoryIds: [],
					},
				],
				actions: {
					classification: {
						type: "autoSplit",
						lines: [
							expect.objectContaining({ categoryId: "" }),
							expect.objectContaining({ categoryId: "" }),
						],
					},
				},
			});
			expect(byId.get(unrelatedRule.id)).toEqual(unrelatedRule);
			for (const rule of byId.values()) {
				const serialized = JSON.stringify(rule);
				expect(serialized).not.toContain(streaming.id);
				expect(serialized).not.toContain(music.id);
			}
		});

		it("satisfies the worked acceptance example across Rules A, B, and C", () => {
			const rules = new TransactionRuleService(db);
			const tags = new TagService(db);
			const group = service.createGroup(budgetId, { name: "Everyday" });
			const groceries = service.createCategory(budgetId, group.id, {
				name: "Groceries",
			});
			const dining = service.createCategory(budgetId, group.id, {
				name: "Dining",
			});
			const coffee = service.createCategory(budgetId, group.id, {
				name: "Coffee",
			});
			const bulk = tags.create(budgetId, { name: "Bulk" }, "owner");
			const urgent = tags.create(budgetId, { name: "Urgent" }, "owner");

			const ruleA = rules.create(
				budgetId,
				{
					name: "Rule A",
					conditions: [
						{
							field: "category",
							operator: "is",
							categoryIds: [groceries.id, dining.id],
						},
					],
					actions: {
						classification: { type: "setCategory", categoryId: dining.id },
					},
				},
				"owner",
			);
			const ruleB = rules.create(
				budgetId,
				{
					name: "Rule B",
					conditions: [
						{
							field: "category",
							operator: "is",
							categoryIds: [groceries.id, coffee.id],
						},
					],
					actions: {
						classification: { type: "setCategory", categoryId: groceries.id },
					},
				},
				"owner",
			);
			const ruleC = rules.create(
				budgetId,
				{
					name: "Rule C",
					conditions: [
						{
							field: "tags",
							operator: "has_any",
							tagIds: [bulk.id, urgent.id],
						},
					],
					actions: {
						removeTagIds: [bulk.id],
						addTagIds: [bulk.id],
					},
				},
				"owner",
			);

			service.deleteCategory(budgetId, groceries.id, dining.id);
			tags.delete(budgetId, bulk.id, "owner");

			const byId = new Map(rules.list(budgetId).map((rule) => [rule.id, rule]));
			expect(byId.get(ruleA.id)).toMatchObject({
				enabled: true,
				hasWarning: false,
				warningMessage: null,
				conditions: [
					{
						field: "category",
						enabled: true,
						operator: "is",
						categoryIds: [dining.id],
					},
				],
				actions: {
					classification: { type: "setCategory", categoryId: dining.id },
				},
			});
			expect(byId.get(ruleB.id)).toMatchObject({
				enabled: true,
				hasWarning: false,
				warningMessage: null,
				conditions: [
					{
						field: "category",
						enabled: true,
						operator: "is",
						categoryIds: [dining.id, coffee.id],
					},
				],
				actions: {
					classification: { type: "setCategory", categoryId: dining.id },
				},
			});
			expect(byId.get(ruleC.id)).toMatchObject({
				enabled: false,
				hasWarning: true,
				warningMessage: 'Tag "Bulk" was deleted.',
				conditions: [
					{
						field: "tags",
						enabled: true,
						operator: "has_any",
						tagIds: [urgent.id],
					},
				],
				actions: {
					removeTagIds: [],
					addTagIds: [],
				},
			});
			expect(
				ruleMatchesFilter(byId.get(ruleC.id) ?? ruleC, "needs_attention"),
			).toBe(true);
		});
	});
});

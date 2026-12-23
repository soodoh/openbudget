import { asc, eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import { AccountService } from "@/lib/services/account-service";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { PayeeService } from "@/lib/services/payee-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TagService } from "@/lib/services/tag-service";
import { TargetService } from "@/lib/services/target-service";
import { createTestDb } from "../test-utils";

describe("BudgetService", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let service: BudgetService;
	let userId: string;

	beforeEach(() => {
		db = createTestDb();
		// Before the first fixture schedule, so a Fresh Start posts none of them.
		service = new BudgetService(db, {
			now: () => new Date("2026-02-28T12:00:00Z"),
		});
		userId = generateId();

		// Seed a test user (required by FK on budget.createdBy)
		db.insert(schema.user)
			.values({
				id: userId,
				name: "Test User",
				email: "test@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
	});

	it("creates a budget and adds creator as owner", () => {
		const budget = service.create(userId, { name: "My Budget" });

		expect(budget).toBeDefined();
		expect(budget.name).toBe("My Budget");
		expect(budget.currency).toBe("USD");
		expect(budget.createdBy).toBe(userId);

		// Verify membership was created
		const members = db
			.select()
			.from(schema.budgetMember)
			.where(eq(schema.budgetMember.budgetId, budget.id))
			.all();
		expect(members).toHaveLength(1);
		expect(members[0].role).toBe("owner");
		expect(members[0].userId).toBe(userId);
	});

	it("creates a budget with specified currency", () => {
		const budget = service.create(userId, {
			name: "Euro Budget",
			currency: "EUR",
		});
		expect(budget.currency).toBe("EUR");
	});

	it("lists only budgets the user is a member of", () => {
		service.create(userId, { name: "Budget 1" });
		service.create(userId, { name: "Budget 2" });

		// Create another user with their own budget
		const otherUserId = generateId();
		db.insert(schema.user)
			.values({
				id: otherUserId,
				name: "Other User",
				email: "other@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		service.create(otherUserId, { name: "Other Budget" });

		const budgets = service.listForUser(userId);
		expect(budgets).toHaveLength(2);
		expect(budgets.map((b) => b.name).sort()).toEqual(["Budget 1", "Budget 2"]);
	});

	it("gets a budget by id", () => {
		const created = service.create(userId, { name: "Find Me" });
		const found = service.getById(created.id);
		expect(found).toBeDefined();
		expect(found?.name).toBe("Find Me");
	});

	it("returns undefined for non-existent budget", () => {
		const found = service.getById(generateId());
		expect(found).toBeUndefined();
	});

	it("updates a budget name", () => {
		const created = service.create(userId, { name: "Old Name" });
		service.update(created.id, { name: "New Name" }, "owner");
		const updated = service.getById(created.id);
		expect(updated?.name).toBe("New Name");
	});

	it("requires an explicit write role to update Reference Monthly Income", () => {
		const { id } = service.create(userId, {
			name: "Budget",
			mode: "zero_based",
		});
		const income = { referenceMonthlyIncome: 235000 };
		expect(() => service.update(id, income, undefined as never)).toThrow(
			expect.objectContaining({ status: 403 }),
		);
		expect(service.getById(id)?.referenceMonthlyIncome).toBeNull();
		service.update(id, income, "editor");
		expect(service.getById(id)).toMatchObject(income);
	});

	it("refuses a Reference Monthly Income outside Zero-Based Mode", () => {
		const { id } = service.create(userId, { name: "Plans", mode: "forecast" });
		for (const referenceMonthlyIncome of [235000, null]) {
			expect(() =>
				service.update(id, { referenceMonthlyIncome }, "owner"),
			).toThrow(
				expect.objectContaining({
					status: 422,
					message:
						"Reference Monthly Income is only available in Zero-Based Mode",
				}),
			);
		}
	});

	it("reports a missing Budget when setting a Reference Monthly Income", () => {
		expect(() =>
			service.update("missing", { referenceMonthlyIncome: 1 }, "owner"),
		).toThrow(
			expect.objectContaining({ status: 404, message: "Budget not found" }),
		);
	});

	it("carries Reference Monthly Income only into a Zero-Based Fresh Start", () => {
		const source = service.create(userId, {
			name: "Original",
			mode: "zero_based",
		});
		service.update(source.id, { referenceMonthlyIncome: 235000 }, "owner");
		const zeroBased = service.freshStart(userId, source.id, {
			name: "Zero-Based",
			month: "2026-04",
		});
		const forecast = service.freshStart(userId, source.id, {
			name: "Forecast",
			month: "2026-04",
			mode: "forecast",
		});

		expect(service.getById(zeroBased.id)).toMatchObject({
			referenceMonthlyIncome: 235000,
		});
		expect(service.getById(forecast.id)).toMatchObject({
			referenceMonthlyIncome: null,
		});
		expect(service.getById(source.id)).toMatchObject({
			referenceMonthlyIncome: 235000,
		});
	});

	it("deletes a budget and cascades to members", () => {
		const created = service.create(userId, { name: "Delete Me" });
		service.delete(created.id);

		const found = service.getById(created.id);
		expect(found).toBeUndefined();

		// Verify members are also deleted (cascade)
		const members = db
			.select()
			.from(schema.budgetMember)
			.where(eq(schema.budgetMember.budgetId, created.id))
			.all();
		expect(members).toHaveLength(0);
	});

	it("returns an empty blank budget and builds the standard template in display order", () => {
		const categories = new CategoryService(db);
		const blank = service.create(userId, { name: "Blank", template: "blank" });
		const standard = service.create(userId, {
			name: "Standard",
			template: "standard",
		});
		expect(categories.listGroupsWithCategories(blank.id)).toEqual([]);
		expect(
			categories.listGroupsWithCategories(standard.id).map((group) => ({
				name: group.name,
				sortOrder: group.sortOrder,
				categories: group.categories.map(({ name, sortOrder }) => [
					name,
					sortOrder,
				]),
			})),
		).toEqual([
			{
				name: "Bills",
				sortOrder: 0,
				categories: [
					["Rent/Mortgage", 0],
					["Utilities", 1],
					["Internet", 2],
					["Phone", 3],
				],
			},
			{
				name: "Everyday",
				sortOrder: 1,
				categories: [
					["Groceries", 0],
					["Dining Out", 1],
					["Transportation", 2],
					["Household", 3],
				],
			},
			{
				name: "Savings",
				sortOrder: 2,
				categories: [
					["Emergency Fund", 0],
					["Vacation", 1],
					["Tech/Home", 2],
				],
			},
		]);
	});

	it("validates currency on create and update", () => {
		expect(() =>
			service.create(userId, { name: "Invalid", currency: "XYZ" }),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(service.listForUser(userId)).toHaveLength(0);
		const created = service.create(userId, { name: "Valid" });
		service.update(created.id, { name: "Updated", currency: "KWD" }, "owner");
		expect(() =>
			service.update(created.id, { name: "Invalid", currency: "usd" }, "owner"),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(service.getById(created.id)).toMatchObject({
			name: "Updated",
			currency: "KWD",
		});
	});

	it("freshStart clones structure and open working balances without copying history or changing the source", () => {
		const original = service.create(userId, {
			name: "Original",
			currency: "CAD",
		});
		db.insert(schema.financialAccount)
			.values([
				{
					id: "checking",
					budgetId: original.id,
					name: "Checking",
					type: "checking",
					sortOrder: 2,
				},
				{
					id: "card",
					budgetId: original.id,
					name: "Card",
					type: "credit_card",
					sortOrder: 5,
				},
				{
					id: "tracking",
					budgetId: original.id,
					name: "Tracking",
					type: "other_asset",
					onBudget: false,
				},
				{ id: "zero", budgetId: original.id, name: "Zero", type: "cash" },
				{
					id: "closed",
					budgetId: original.id,
					name: "Closed",
					type: "credit_card",
					closed: true,
				},
			])
			.run();
		db.insert(schema.categoryGroup)
			.values({
				id: "group",
				budgetId: original.id,
				name: "Cards",
				sortOrder: 3,
				isHidden: true,
			})
			.run();
		db.insert(schema.category)
			.values([
				{
					id: "payment",
					groupId: "group",
					name: "Card",
					linkedAccountId: "card",
					sortOrder: 4,
					isHidden: true,
					notes: "Pay in full",
				},
				{
					id: "closed-payment",
					groupId: "group",
					name: "Closed card",
					linkedAccountId: "closed",
					sortOrder: 7,
				},
			])
			.run();
		db.insert(schema.target)
			.values({
				id: "target",
				categoryId: "payment",
				cadence: "custom",
				rolloverBehavior: "set_aside",
				legacyType: "debt_payoff",
				amount: 5000,
				targetDate: "2026-12-01",
				monthlyContribution: 900,
			})
			.run();
		db.insert(schema.monthlyBudget)
			.values({
				id: "old-assignment",
				categoryId: "payment",
				month: "2026-03",
				assigned: 800,
			})
			.run();
		db.insert(schema.transaction)
			.values([
				{
					id: "deposit",
					accountId: "checking",
					date: "2026-03-01",
					amount: 25000,
					cleared: true,
				},
				{
					id: "withdrawal",
					accountId: "checking",
					date: "2026-03-02",
					amount: -10000,
					cleared: false,
				},
				{ id: "debt", accountId: "card", date: "2026-03-02", amount: -5000 },
				{
					id: "assets",
					accountId: "tracking",
					date: "2026-03-03",
					amount: 7700,
				},
				{
					id: "closed-entry",
					accountId: "closed",
					date: "2026-03-03",
					amount: -999,
				},
			])
			.run();

		const sourceBefore = service.getById(original.id);
		const copy = service.freshStart(userId, original.id, {
			name: "New Budget",
			month: "2026-04",
		});
		expect(copy).toMatchObject({
			name: "New Budget",
			currency: "CAD",
			createdBy: userId,
		});
		expect(copy.id).not.toBe(original.id);
		expect(service.listForUser(userId)).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ id: copy.id, role: "owner" }),
			]),
		);
		const accounts = db
			.select()
			.from(schema.financialAccount)
			.where(eq(schema.financialAccount.budgetId, copy.id))
			.all();
		expect(accounts.map(({ name }) => name).sort()).toEqual([
			"Card",
			"Checking",
			"Tracking",
			"Zero",
		]);
		const accountsByName = Object.fromEntries(
			accounts.map((account) => [account.name, account]),
		);
		expect(accountsByName.Checking.sortOrder).toBe(2);
		expect(accountsByName.Tracking.onBudget).toBe(false);
		const groups = new CategoryService(db).listGroupsWithCategories(copy.id);
		expect(groups[0]).toMatchObject({
			sortOrder: 3,
			isHidden: true,
			name: "Cards",
		});
		expect(groups[0].categories).toHaveLength(1);
		const [payment] = groups[0].categories;
		expect(payment).toMatchObject({
			name: "Card",
			linkedAccountId: accountsByName.Card.id,
			sortOrder: 4,
			isHidden: true,
			notes: "Pay in full",
		});
		expect(payment.id).not.toBe("payment");
		expect(
			db
				.select()
				.from(schema.target)
				.where(eq(schema.target.categoryId, payment.id))
				.get(),
		).toMatchObject({
			legacyType: "debt_payoff",
			amount: 5000,
			targetDate: "2026-12-01",
			monthlyContribution: 900,
		});
		const openings = db
			.select()
			.from(schema.transaction)
			.where(eq(schema.transaction.entryKind, "opening"))
			.all();
		expect(openings).toHaveLength(3);
		expect(openings).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					accountId: accountsByName.Checking.id,
					amount: 15000,
					date: "2026-04-01",
					cleared: true,
				}),
				expect.objectContaining({
					accountId: accountsByName.Card.id,
					amount: -5000,
					date: "2026-04-01",
				}),
				expect.objectContaining({
					accountId: accountsByName.Tracking.id,
					amount: 7700,
					date: "2026-04-01",
				}),
			]),
		);
		expect(
			new BudgetGridService(db).getGridData(copy.id, "2026-04").readyToAssign,
		).toBe(15000);
		expect(service.getById(original.id)).toEqual(sourceBefore);
		expect(db.select().from(schema.monthlyBudget).all()).toHaveLength(1);
		expect(
			db
				.select()
				.from(schema.transaction)
				.where(eq(schema.transaction.entryKind, "normal"))
				.all(),
		).toHaveLength(5);
	});

	it("rejects a fresh start by an editor or viewer and rejects invalid months or modes atomically", () => {
		const original = service.create(userId, { name: "Original" });
		db.insert(schema.user)
			.values([
				{
					id: "editor",
					name: "Editor",
					email: "editor@example.com",
					emailVerified: false,
					createdAt: new Date(),
					updatedAt: new Date(),
				},
				{
					id: "viewer",
					name: "Viewer",
					email: "viewer@example.com",
					emailVerified: false,
					createdAt: new Date(),
					updatedAt: new Date(),
				},
			])
			.run();
		db.insert(schema.budgetMember)
			.values([
				{
					id: "editor-membership",
					budgetId: original.id,
					userId: "editor",
					role: "editor",
				},
				{
					id: "viewer-membership",
					budgetId: original.id,
					userId: "viewer",
					role: "viewer",
				},
			])
			.run();
		const budgetsBefore = db.select().from(schema.budget).all();
		expect(() =>
			service.freshStart("editor", original.id, {
				name: "Copy",
				month: "2026-04",
			}),
		).toThrow(expect.objectContaining({ status: 403 }));
		expect(() =>
			service.freshStart("viewer", original.id, {
				name: "Copy",
				month: "2026-04",
			}),
		).toThrow(expect.objectContaining({ status: 403 }));
		expect(() =>
			service.freshStart(userId, original.id, {
				name: "Copy",
				month: "2026-13",
			}),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(() =>
			service.freshStart(userId, original.id, {
				name: "Copy",
				month: "2026-04",
				mode: "hybrid" as never,
			}),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(db.select().from(schema.budget).all()).toEqual(budgetsBefore);
	});

	it("zero_based → zero_based freshStart preserves timezone, payees, active scheduled transactions, import mappings, CC payment categories, and targets while leaving source untouched", () => {
		const original = service.create(userId, {
			name: "ZB Source",
			currency: "EUR",
			mode: "zero_based",
			timezone: "Europe/Berlin",
		});
		db.insert(schema.financialAccount)
			.values([
				{
					id: "zb-checking",
					budgetId: original.id,
					name: "Checking",
					type: "checking",
					onBudget: true,
					sortOrder: 0,
				},
				{
					id: "zb-card",
					budgetId: original.id,
					name: "Visa",
					type: "credit_card",
					onBudget: true,
					sortOrder: 1,
				},
				{
					id: "zb-tracking",
					budgetId: original.id,
					name: "Brokerage",
					type: "other_asset",
					onBudget: false,
					sortOrder: 2,
				},
				{
					id: "zb-closed",
					budgetId: original.id,
					name: "Old Bank",
					type: "checking",
					onBudget: true,
					closed: true,
					sortOrder: 3,
				},
			])
			.run();
		db.insert(schema.categoryGroup)
			.values([
				{
					id: "zb-bills",
					budgetId: original.id,
					name: "Bills",
					kind: "expense",
					sortOrder: 0,
					isHidden: false,
				},
				{
					id: "zb-cc-group",
					budgetId: original.id,
					name: "Credit Card Payments",
					kind: "cc_payment",
					sortOrder: 1,
					isHidden: false,
				},
			])
			.run();
		db.insert(schema.category)
			.values([
				{
					id: "zb-rent",
					groupId: "zb-bills",
					name: "Rent",
					sortOrder: 0,
					isHidden: true,
					notes: "Due on the 1st",
				},
				{
					id: "zb-visa-pay",
					groupId: "zb-cc-group",
					name: "Visa",
					sortOrder: 0,
					linkedAccountId: "zb-card",
				},
			])
			.run();
		const targets = new TargetService(db);
		const rentTarget = targets.upsert(
			original.id,
			"zb-rent",
			{
				cadence: "monthly",
				rolloverBehavior: "set_aside",
				amount: 180000,
				dayOfMonth: 31,
			},
			"editor",
		);
		const visaTarget = targets.upsert(
			original.id,
			"zb-visa-pay",
			{
				type: "debt_payoff",
				amount: 80000,
				targetDate: "2026-12-15",
				monthlyContribution: 12500,
			},
			"editor",
		);
		db.insert(schema.payee)
			.values([
				{
					id: "zb-landlord",
					budgetId: original.id,
					name: "Landlord",
					autoCategoryId: "zb-rent",
					autoCategoryMode: "always",
				},
				{
					id: "zb-coffee",
					budgetId: original.id,
					name: "Coffee Shop",
					autoCategoryId: null,
					autoCategoryMode: "off",
					isHidden: true,
				},
			])
			.run();
		db.insert(schema.scheduledTransaction)
			.values([
				{
					id: "zb-sched-active",
					accountId: "zb-checking",
					frequency: "monthly",
					nextDate: "2026-05-01",
					endDate: "2026-12-01",
					anchorDay: 31,
					autoPost: true,
					status: "active",
					amount: -180000,
					payeeId: "zb-landlord",
					categoryId: "zb-rent",
					memo: "Monthly rent",
				},
				{
					id: "zb-sched-open-ended",
					accountId: "zb-card",
					frequency: "custom_days",
					intervalDays: 14,
					nextDate: "2026-04-15",
					endDate: null,
					anchorDay: 15,
					autoPost: false,
					status: "active",
					amount: -2500,
					payeeId: "zb-coffee",
					categoryId: null,
					memo: "Beans",
				},
				{
					id: "zb-sched-paused",
					accountId: "zb-checking",
					frequency: "monthly",
					nextDate: "2026-05-01",
					endDate: null,
					autoPost: true,
					status: "paused",
					amount: -4000,
					payeeId: "zb-landlord",
					categoryId: "zb-rent",
					memo: "Paused schedule",
				},
				{
					id: "zb-sched-status-ended",
					accountId: "zb-checking",
					frequency: "monthly",
					nextDate: "2026-05-01",
					endDate: null,
					autoPost: true,
					status: "ended",
					amount: -3000,
					payeeId: "zb-landlord",
					categoryId: "zb-rent",
					memo: "Explicitly ended schedule",
				},
				{
					id: "zb-sched-ended",
					accountId: "zb-checking",
					frequency: "monthly",
					nextDate: "2026-03-01",
					endDate: "2026-03-31",
					amount: -5000,
					payeeId: "zb-landlord",
					categoryId: "zb-rent",
					memo: "Ended before start month",
				},
				{
					id: "zb-sched-closed-acct",
					accountId: "zb-closed",
					frequency: "monthly",
					nextDate: "2026-05-01",
					endDate: null,
					amount: -1000,
					payeeId: null,
					categoryId: "zb-rent",
					memo: "On closed account",
				},
			])
			.run();
		db.insert(schema.importMapping)
			.values({
				id: "zb-mapping",
				budgetId: original.id,
				name: "Sparkasse CSV",
				fileType: "csv",
				columnMap: { date: "Buchungstag", amount: "Betrag", payee: "Name" },
			})
			.run();
		db.insert(schema.transaction)
			.values([
				{
					id: "zb-tx-1",
					accountId: "zb-checking",
					date: "2026-03-10",
					amount: 300000,
					cleared: true,
				},
				{
					id: "zb-tx-2",
					accountId: "zb-card",
					date: "2026-03-12",
					amount: -45000,
					cleared: true,
				},
				{
					id: "zb-tx-3",
					accountId: "zb-tracking",
					date: "2026-03-15",
					amount: 900000,
					cleared: true,
				},
			])
			.run();

		const copy = service.freshStart(userId, original.id, {
			name: "ZB Fresh",
			month: "2026-04",
			mode: "zero_based",
		});

		expect(copy).toMatchObject({
			name: "ZB Fresh",
			currency: "EUR",
			mode: "zero_based",
			timezone: "Europe/Berlin",
		});

		const copiedGroups = new CategoryService(db).listGroupsWithCategories(
			copy.id,
		);
		expect(copiedGroups.map((g) => ({ name: g.name, kind: g.kind }))).toEqual([
			{ name: "Bills", kind: "expense" },
			{ name: "Credit Card Payments", kind: "cc_payment" },
		]);
		const rent = copiedGroups[0].categories[0];
		const visaPay = copiedGroups[1].categories[0];
		expect(rent).toMatchObject({
			name: "Rent",
			isHidden: true,
			notes: "Due on the 1st",
		});

		const copiedAccounts = db
			.select()
			.from(schema.financialAccount)
			.where(eq(schema.financialAccount.budgetId, copy.id))
			.all();
		const accountsByName = Object.fromEntries(
			copiedAccounts.map((a) => [a.name, a]),
		);
		expect(Object.keys(accountsByName).sort()).toEqual([
			"Brokerage",
			"Checking",
			"Visa",
		]);
		expect(visaPay.linkedAccountId).toBe(accountsByName.Visa.id);

		const copiedPayees = db
			.select()
			.from(schema.payee)
			.where(eq(schema.payee.budgetId, copy.id))
			.all();
		const payeesByName = Object.fromEntries(
			copiedPayees.map((p) => [p.name, p]),
		);
		expect(Object.keys(payeesByName).sort()).toEqual([
			"Coffee Shop",
			"Landlord",
		]);
		expect(payeesByName.Landlord).toMatchObject({
			autoCategoryId: rent.id,
			autoCategoryMode: "always",
			isHidden: false,
		});
		expect(payeesByName["Coffee Shop"]).toMatchObject({
			autoCategoryId: null,
			autoCategoryMode: "off",
			isHidden: true,
		});

		const copiedSchedules = db
			.select({ schedule: schema.scheduledTransaction })
			.from(schema.scheduledTransaction)
			.innerJoin(
				schema.financialAccount,
				eq(schema.scheduledTransaction.accountId, schema.financialAccount.id),
			)
			.where(eq(schema.financialAccount.budgetId, copy.id))
			.all()
			.map((row) => row.schedule);
		expect(copiedSchedules).toHaveLength(2);
		expect(copiedSchedules).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					accountId: accountsByName.Checking.id,
					frequency: "monthly",
					nextDate: "2026-05-01",
					endDate: "2026-12-01",
					anchorDay: 31,
					autoPost: true,
					status: "active",
					amount: -180000,
					payeeId: payeesByName.Landlord.id,
					categoryId: rent.id,
					memo: "Monthly rent",
				}),
				expect.objectContaining({
					accountId: accountsByName.Visa.id,
					frequency: "custom_days",
					intervalDays: 14,
					nextDate: "2026-04-15",
					endDate: null,
					anchorDay: 15,
					autoPost: false,
					status: "active",
					amount: -2500,
					payeeId: payeesByName["Coffee Shop"].id,
					categoryId: null,
					memo: "Beans",
				}),
			]),
		);

		const copiedMappings = db
			.select()
			.from(schema.importMapping)
			.where(eq(schema.importMapping.budgetId, copy.id))
			.all();
		expect(copiedMappings).toHaveLength(1);
		expect(copiedMappings[0]).toMatchObject({
			name: "Sparkasse CSV",
			fileType: "csv",
			columnMap: { date: "Buchungstag", amount: "Betrag", payee: "Name" },
		});
		expect(copiedMappings[0].id).not.toBe("zb-mapping");

		const clonedTargets = targets.list(copy.id);
		expect(clonedTargets).toHaveLength(2);
		expect(clonedTargets).toEqual(
			expect.arrayContaining([
				{ ...rentTarget, id: expect.any(String), categoryId: rent.id },
				{ ...visaTarget, id: expect.any(String), categoryId: visaPay.id },
			]),
		);
		expect(clonedTargets.map(({ id }) => id)).not.toContain(rentTarget.id);
		expect(clonedTargets.map(({ id }) => id)).not.toContain(visaTarget.id);

		expect(
			new BudgetGridService(db).getGridData(copy.id, "2026-04").readyToAssign,
		).toBe(300000);

		// Source budget remains completely untouched
		expect(
			db
				.select()
				.from(schema.payee)
				.where(eq(schema.payee.budgetId, original.id))
				.all(),
		).toHaveLength(2);
		expect(
			db
				.select()
				.from(schema.importMapping)
				.where(eq(schema.importMapping.budgetId, original.id))
				.all(),
		).toHaveLength(1);
		expect(
			db
				.select({ id: schema.scheduledTransaction.id })
				.from(schema.scheduledTransaction)
				.innerJoin(
					schema.financialAccount,
					eq(schema.scheduledTransaction.accountId, schema.financialAccount.id),
				)
				.where(eq(schema.financialAccount.budgetId, original.id))
				.all(),
		).toHaveLength(6);
	});

	it("zero_based → zero_based freshStart drops closed credit card payment categories and targets and omits empty cc_payment groups", () => {
		const mixedSource = service.create(userId, {
			name: "Mixed Cards ZB",
			mode: "zero_based",
		});
		db.insert(schema.financialAccount)
			.values([
				{
					id: "mc-open-card",
					budgetId: mixedSource.id,
					name: "Open Visa",
					type: "credit_card",
					onBudget: true,
					closed: false,
					sortOrder: 0,
				},
				{
					id: "mc-closed-card",
					budgetId: mixedSource.id,
					name: "Closed Mastercard",
					type: "credit_card",
					onBudget: true,
					closed: true,
					sortOrder: 1,
				},
			])
			.run();
		db.insert(schema.categoryGroup)
			.values([
				{
					id: "mc-bills",
					budgetId: mixedSource.id,
					name: "Bills",
					kind: "expense",
					sortOrder: 0,
				},
				{
					id: "mc-cc",
					budgetId: mixedSource.id,
					name: "Credit Card Payments",
					kind: "cc_payment",
					sortOrder: 1,
				},
			])
			.run();
		db.insert(schema.category)
			.values([
				{
					id: "mc-rent",
					groupId: "mc-bills",
					name: "Rent",
					sortOrder: 0,
				},
				{
					id: "mc-open-pay",
					groupId: "mc-cc",
					name: "Open Visa",
					linkedAccountId: "mc-open-card",
					sortOrder: 0,
				},
				{
					id: "mc-closed-pay",
					groupId: "mc-cc",
					name: "Closed Mastercard",
					linkedAccountId: "mc-closed-card",
					sortOrder: 1,
				},
			])
			.run();
		db.insert(schema.target)
			.values([
				{
					id: "mc-open-target",
					categoryId: "mc-open-pay",
					cadence: "custom",
					rolloverBehavior: "set_aside",
					legacyType: "debt_payoff",
					amount: 20000,
				},
				{
					id: "mc-closed-target",
					categoryId: "mc-closed-pay",
					cadence: "custom",
					rolloverBehavior: "set_aside",
					legacyType: "debt_payoff",
					amount: 10000,
				},
			])
			.run();
		db.insert(schema.payee)
			.values({
				id: "mc-closed-payee",
				budgetId: mixedSource.id,
				name: "Mastercard Payment",
				autoCategoryId: "mc-closed-pay",
			})
			.run();

		const mixedCopy = service.freshStart(userId, mixedSource.id, {
			name: "Mixed Cards Fresh",
			month: "2026-04",
			mode: "zero_based",
		});
		const mixedGroups = new CategoryService(db).listGroupsWithCategories(
			mixedCopy.id,
		);
		expect(mixedGroups.map((g) => ({ name: g.name, kind: g.kind }))).toEqual([
			{ name: "Bills", kind: "expense" },
			{ name: "Credit Card Payments", kind: "cc_payment" },
		]);
		expect(mixedGroups[1].categories.map((c) => c.name)).toEqual(["Open Visa"]);
		expect(mixedGroups[1].categories[0].linkedAccountId).not.toBeNull();

		const mixedCopyTargets = db
			.select({ target: schema.target })
			.from(schema.target)
			.innerJoin(
				schema.category,
				eq(schema.target.categoryId, schema.category.id),
			)
			.innerJoin(
				schema.categoryGroup,
				eq(schema.category.groupId, schema.categoryGroup.id),
			)
			.where(eq(schema.categoryGroup.budgetId, mixedCopy.id))
			.all();
		expect(mixedCopyTargets).toHaveLength(1);
		expect(mixedCopyTargets[0].target).toMatchObject({
			categoryId: mixedGroups[1].categories[0].id,
			amount: 20000,
		});

		const mixedCopyPayee = db
			.select()
			.from(schema.payee)
			.where(eq(schema.payee.budgetId, mixedCopy.id))
			.get();
		expect(mixedCopyPayee?.autoCategoryId).toBeNull();

		// When ALL credit cards are closed, the empty cc_payment group is omitted entirely
		const allClosedSource = service.create(userId, {
			name: "All Closed Cards ZB",
			mode: "zero_based",
		});
		db.insert(schema.financialAccount)
			.values([
				{
					id: "ac-checking",
					budgetId: allClosedSource.id,
					name: "Checking",
					type: "checking",
					onBudget: true,
					closed: false,
					sortOrder: 0,
				},
				{
					id: "ac-closed-card",
					budgetId: allClosedSource.id,
					name: "Old Amex",
					type: "credit_card",
					onBudget: true,
					closed: true,
					sortOrder: 1,
				},
			])
			.run();
		db.insert(schema.categoryGroup)
			.values([
				{
					id: "ac-bills",
					budgetId: allClosedSource.id,
					name: "Bills",
					kind: "expense",
					sortOrder: 0,
				},
				{
					id: "ac-cc",
					budgetId: allClosedSource.id,
					name: "Credit Card Payments",
					kind: "cc_payment",
					sortOrder: 1,
				},
			])
			.run();
		db.insert(schema.category)
			.values([
				{
					id: "ac-rent",
					groupId: "ac-bills",
					name: "Rent",
					sortOrder: 0,
				},
				{
					id: "ac-closed-pay",
					groupId: "ac-cc",
					name: "Old Amex",
					linkedAccountId: "ac-closed-card",
					sortOrder: 0,
				},
			])
			.run();
		db.insert(schema.target)
			.values({
				id: "ac-closed-target",
				categoryId: "ac-closed-pay",
				cadence: "custom",
				rolloverBehavior: "set_aside",
				legacyType: "debt_payoff",
				amount: 5000,
			})
			.run();

		const allClosedCopy = service.freshStart(userId, allClosedSource.id, {
			name: "All Closed Fresh",
			month: "2026-04",
			mode: "zero_based",
		});
		const allClosedGroups = new CategoryService(db).listGroupsWithCategories(
			allClosedCopy.id,
		);
		expect(
			allClosedGroups.map((g) => ({ name: g.name, kind: g.kind })),
		).toEqual([{ name: "Bills", kind: "expense" }]);
		expect(
			db
				.select({ target: schema.target })
				.from(schema.target)
				.innerJoin(
					schema.category,
					eq(schema.target.categoryId, schema.category.id),
				)
				.innerJoin(
					schema.categoryGroup,
					eq(schema.category.groupId, schema.categoryGroup.id),
				)
				.where(eq(schema.categoryGroup.budgetId, allClosedCopy.id))
				.all(),
		).toHaveLength(0);
	});

	it("forecast → forecast freshStart preserves income and expense groups, payees, schedules, import mappings, and creates no CC payment categories or targets", () => {
		const original = service.create(userId, {
			name: "Forecast Source",
			currency: "GBP",
			mode: "forecast",
			timezone: "Europe/London",
		});
		db.insert(schema.financialAccount)
			.values([
				{
					id: "fc-checking",
					budgetId: original.id,
					name: "Current Account",
					type: "checking",
					onBudget: true,
					sortOrder: 0,
				},
				{
					id: "fc-card",
					budgetId: original.id,
					name: "Amex",
					type: "credit_card",
					onBudget: true,
					sortOrder: 1,
				},
				{
					id: "fc-tracking",
					budgetId: original.id,
					name: "ISA",
					type: "other_asset",
					onBudget: false,
					sortOrder: 2,
				},
			])
			.run();
		db.insert(schema.categoryGroup)
			.values([
				{
					id: "fc-inc-group",
					budgetId: original.id,
					name: "Income Streams",
					kind: "income",
					sortOrder: 0,
					isHidden: false,
				},
				{
					id: "fc-exp-group",
					budgetId: original.id,
					name: "Living",
					kind: "expense",
					sortOrder: 1,
					isHidden: false,
				},
			])
			.run();
		db.insert(schema.category)
			.values([
				{
					id: "fc-salary",
					groupId: "fc-inc-group",
					name: "Salary",
					sortOrder: 0,
					notes: "Net pay",
				},
				{
					id: "fc-groceries",
					groupId: "fc-exp-group",
					name: "Groceries",
					sortOrder: 0,
					isHidden: true,
					notes: "Weekly shop",
				},
			])
			.run();
		db.insert(schema.payee)
			.values([
				{
					id: "fc-employer",
					budgetId: original.id,
					name: "Acme Corp",
					autoCategoryId: "fc-salary",
				},
				{
					id: "fc-market",
					budgetId: original.id,
					name: "Tesco",
					autoCategoryId: "fc-groceries",
				},
			])
			.run();
		db.insert(schema.scheduledTransaction)
			.values({
				id: "fc-sched-payday",
				accountId: "fc-checking",
				frequency: "monthly",
				nextDate: "2026-05-01",
				amount: 450000,
				payeeId: "fc-employer",
				categoryId: "fc-salary",
				memo: "Payday",
			})
			.run();
		db.insert(schema.importMapping)
			.values({
				id: "fc-mapping",
				budgetId: original.id,
				name: "Monzo CSV",
				fileType: "csv",
				columnMap: { date: "Date", amount: "Amount" },
			})
			.run();
		db.insert(schema.transaction)
			.values([
				{
					id: "fc-tx-1",
					accountId: "fc-checking",
					date: "2026-03-01",
					amount: 120000,
					cleared: true,
				},
				{
					id: "fc-tx-2",
					accountId: "fc-card",
					date: "2026-03-05",
					amount: -30000,
					cleared: true,
				},
				{
					id: "fc-tx-3",
					accountId: "fc-tracking",
					date: "2026-03-10",
					amount: 500000,
					cleared: true,
				},
			])
			.run();

		// Omit mode to confirm default preserves source mode ("forecast")
		const sourceBefore = service.getById(original.id);
		const copy = service.freshStart(userId, original.id, {
			name: "Forecast Fresh",
			month: "2026-04",
		});

		expect(copy).toMatchObject({
			name: "Forecast Fresh",
			currency: "GBP",
			mode: "forecast",
			timezone: "Europe/London",
		});

		const groups = new CategoryService(db).listGroupsWithCategories(copy.id);
		expect(groups.map((g) => ({ name: g.name, kind: g.kind }))).toEqual([
			{ name: "Income Streams", kind: "income" },
			{ name: "Living", kind: "expense" },
		]);
		const salary = groups[0].categories[0];
		const groceries = groups[1].categories[0];
		expect(salary).toMatchObject({
			name: "Salary",
			notes: "Net pay",
			linkedAccountId: null,
		});
		expect(groceries).toMatchObject({
			name: "Groceries",
			isHidden: true,
			notes: "Weekly shop",
			linkedAccountId: null,
		});

		// No CC payment groups or targets
		expect(groups.some((g) => g.kind === "cc_payment")).toBe(false);
		expect(
			groups
				.flatMap((g) => g.categories)
				.some((c) => c.linkedAccountId !== null),
		).toBe(false);
		expect(
			db
				.select({ target: schema.target })
				.from(schema.target)
				.innerJoin(
					schema.category,
					eq(schema.target.categoryId, schema.category.id),
				)
				.innerJoin(
					schema.categoryGroup,
					eq(schema.category.groupId, schema.categoryGroup.id),
				)
				.where(eq(schema.categoryGroup.budgetId, copy.id))
				.all(),
		).toHaveLength(0);

		const copiedPayees = db
			.select()
			.from(schema.payee)
			.where(eq(schema.payee.budgetId, copy.id))
			.all();
		const payeesByName = Object.fromEntries(
			copiedPayees.map((p) => [p.name, p]),
		);
		expect(payeesByName["Acme Corp"].autoCategoryId).toBe(salary.id);
		expect(payeesByName.Tesco.autoCategoryId).toBe(groceries.id);

		const copiedAccounts = db
			.select()
			.from(schema.financialAccount)
			.where(eq(schema.financialAccount.budgetId, copy.id))
			.all();
		const accountsByName = Object.fromEntries(
			copiedAccounts.map((a) => [a.name, a]),
		);
		const copiedSchedules = db
			.select({ schedule: schema.scheduledTransaction })
			.from(schema.scheduledTransaction)
			.innerJoin(
				schema.financialAccount,
				eq(schema.scheduledTransaction.accountId, schema.financialAccount.id),
			)
			.where(eq(schema.financialAccount.budgetId, copy.id))
			.all()
			.map((row) => row.schedule);
		expect(copiedSchedules).toHaveLength(1);
		expect(copiedSchedules[0]).toMatchObject({
			accountId: accountsByName["Current Account"].id,
			payeeId: payeesByName["Acme Corp"].id,
			categoryId: salary.id,
			amount: 450000,
			memo: "Payday",
		});

		const copiedMappings = db
			.select()
			.from(schema.importMapping)
			.where(eq(schema.importMapping.budgetId, copy.id))
			.all();
		expect(copiedMappings).toHaveLength(1);
		expect(copiedMappings[0].name).toBe("Monzo CSV");

		// Source untouched
		expect(service.getById(original.id)).toEqual(sourceBefore);
		expect(
			db
				.select()
				.from(schema.transaction)
				.where(eq(schema.transaction.entryKind, "normal"))
				.all(),
		).toHaveLength(3);
	});

	it("zero_based → forecast freshStart drops CC payment categories and targets, seeds default Income group, remaps payees/schedules, and invokes Forecast extension hooks atomically", () => {
		const original = service.create(userId, {
			name: "ZB To Forecast",
			currency: "USD",
			mode: "zero_based",
			timezone: "America/Chicago",
		});
		db.insert(schema.financialAccount)
			.values([
				{
					id: "z2f-checking",
					budgetId: original.id,
					name: "Checking",
					type: "checking",
					onBudget: true,
					sortOrder: 0,
				},
				{
					id: "z2f-card",
					budgetId: original.id,
					name: "Sapphire",
					type: "credit_card",
					onBudget: true,
					sortOrder: 1,
				},
				{
					id: "z2f-tracking",
					budgetId: original.id,
					name: "401k",
					type: "other_asset",
					onBudget: false,
					sortOrder: 2,
				},
			])
			.run();
		db.insert(schema.categoryGroup)
			.values([
				{
					id: "z2f-bills",
					budgetId: original.id,
					name: "Bills",
					kind: "expense",
					sortOrder: 0,
					isHidden: false,
				},
				{
					id: "z2f-cc-group",
					budgetId: original.id,
					name: "Credit Card Payments",
					kind: "cc_payment",
					sortOrder: 1,
					isHidden: false,
				},
			])
			.run();
		db.insert(schema.category)
			.values([
				{
					id: "z2f-internet",
					groupId: "z2f-bills",
					name: "Internet",
					sortOrder: 0,
					isHidden: true,
					notes: "Fiber plan",
				},
				{
					id: "z2f-cc-cat",
					groupId: "z2f-cc-group",
					name: "Sapphire",
					sortOrder: 0,
					linkedAccountId: "z2f-card",
				},
			])
			.run();
		db.insert(schema.target)
			.values([
				{
					id: "z2f-target-internet",
					categoryId: "z2f-internet",
					cadence: "monthly",
					rolloverBehavior: "set_aside",
					amount: 8000,
				},
				{
					id: "z2f-target-cc",
					categoryId: "z2f-cc-cat",
					cadence: "custom",
					rolloverBehavior: "set_aside",
					legacyType: "debt_payoff",
					amount: 50000,
				},
			])
			.run();
		db.insert(schema.payee)
			.values([
				{
					id: "z2f-isp",
					budgetId: original.id,
					name: "Fiber ISP",
					autoCategoryId: "z2f-internet",
				},
				{
					id: "z2f-cc-payee",
					budgetId: original.id,
					name: "Chase Card Payment",
					autoCategoryId: "z2f-cc-cat",
					autoCategoryMode: "always",
				},
			])
			.run();
		db.insert(schema.scheduledTransaction)
			.values([
				{
					id: "z2f-sched-isp",
					accountId: "z2f-checking",
					frequency: "monthly",
					nextDate: "2026-05-05",
					amount: -8000,
					payeeId: "z2f-isp",
					categoryId: "z2f-internet",
					memo: "Fiber",
				},
				{
					id: "z2f-sched-cc",
					accountId: "z2f-checking",
					frequency: "monthly",
					nextDate: "2026-05-15",
					amount: -50000,
					payeeId: "z2f-cc-payee",
					categoryId: "z2f-cc-cat",
					memo: "Card payment",
				},
			])
			.run();
		db.insert(schema.importMapping)
			.values({
				id: "z2f-mapping",
				budgetId: original.id,
				name: "Chase CSV",
				fileType: "csv",
				columnMap: { date: "Posting Date", amount: "Amount" },
			})
			.run();
		db.insert(schema.transaction)
			.values([
				{
					id: "z2f-tx-1",
					accountId: "z2f-checking",
					date: "2026-03-01",
					amount: 200000,
					cleared: true,
				},
				{
					id: "z2f-tx-2",
					accountId: "z2f-card",
					date: "2026-03-02",
					amount: -50000,
					cleared: true,
				},
				{
					id: "z2f-tx-3",
					accountId: "z2f-tracking",
					date: "2026-03-03",
					amount: 1500000,
					cleared: true,
				},
			])
			.run();

		const hookCategories: Array<{
			sourceCategoryId: string;
			categoryName: string;
			groupName: string;
			sourceMode: string;
			targetMode: string;
		}> = [];
		let afterCloneSeen = false;

		const copy = service.freshStart(
			userId,
			original.id,
			{
				name: "Converted Forecast",
				month: "2026-04",
				mode: "forecast",
			},
			{
				onForecastExpenseCategory: (ctx) => {
					hookCategories.push({
						sourceCategoryId: ctx.sourceCategoryId,
						categoryName: ctx.categoryName,
						groupName: ctx.groupName,
						sourceMode: ctx.sourceMode,
						targetMode: ctx.targetMode,
					});
				},
				afterClone: (ctx) => {
					afterCloneSeen =
						ctx.sourceBudgetId === original.id &&
						ctx.targetBudgetId.length > 0 &&
						ctx.sourceMode === "zero_based" &&
						ctx.targetMode === "forecast" &&
						ctx.categoryIds.has("z2f-internet") &&
						!ctx.categoryIds.has("z2f-cc-cat");
				},
			},
		);

		expect(copy).toMatchObject({
			name: "Converted Forecast",
			currency: "USD",
			mode: "forecast",
			timezone: "America/Chicago",
		});

		const groups = new CategoryService(db).listGroupsWithCategories(copy.id);
		expect(
			groups.map((g) => ({
				name: g.name,
				kind: g.kind,
				categories: g.categories.map((c) => c.name),
			})),
		).toEqual([
			{
				name: "Income",
				kind: "income",
				categories: ["Paycheck", "Interest & Dividends", "Other Income"],
			},
			{
				name: "Bills",
				kind: "expense",
				categories: ["Internet"],
			},
		]);

		const internet = groups[1].categories[0];
		expect(internet).toMatchObject({
			name: "Internet",
			isHidden: true,
			notes: "Fiber plan",
			linkedAccountId: null,
		});

		// Zero targets in Forecast Mode target budget
		expect(new TargetService(db).list(copy.id)).toHaveLength(0);

		// Payees remapped: preserved expense category kept, dropped CC category cleared to null
		const copiedPayees = db
			.select()
			.from(schema.payee)
			.where(eq(schema.payee.budgetId, copy.id))
			.all();
		const payeesByName = Object.fromEntries(
			copiedPayees.map((p) => [p.name, p]),
		);
		expect(payeesByName["Fiber ISP"]).toMatchObject({
			autoCategoryId: internet.id,
			autoCategoryMode: "auto_learn",
		});
		expect(payeesByName["Chase Card Payment"]).toMatchObject({
			autoCategoryId: null,
			autoCategoryMode: "always",
		});

		// Schedules remapped: dropped CC category cleared to null
		const copiedSchedules = db
			.select({ schedule: schema.scheduledTransaction })
			.from(schema.scheduledTransaction)
			.innerJoin(
				schema.financialAccount,
				eq(schema.scheduledTransaction.accountId, schema.financialAccount.id),
			)
			.where(eq(schema.financialAccount.budgetId, copy.id))
			.all()
			.map((r) => r.schedule);
		expect(copiedSchedules).toHaveLength(2);
		expect(copiedSchedules).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ memo: "Fiber", categoryId: internet.id }),
				expect.objectContaining({ memo: "Card payment", categoryId: null }),
			]),
		);

		// Open accounts including credit card & tracking cloned with opening balances
		const copiedAccounts = db
			.select()
			.from(schema.financialAccount)
			.where(eq(schema.financialAccount.budgetId, copy.id))
			.all();
		expect(copiedAccounts.map((a) => a.name).sort()).toEqual([
			"401k",
			"Checking",
			"Sapphire",
		]);

		// Import mappings cloned
		expect(
			db
				.select()
				.from(schema.importMapping)
				.where(eq(schema.importMapping.budgetId, copy.id))
				.all(),
		).toHaveLength(1);

		// Extension hooks invoked for expense categories only
		expect(hookCategories).toEqual([
			{
				sourceCategoryId: "z2f-internet",
				categoryName: "Internet",
				groupName: "Bills",
				sourceMode: "zero_based",
				targetMode: "forecast",
			},
		]);
		expect(afterCloneSeen).toBe(true);

		// Source budget untouched (still has 2 targets and cc_payment group)
		expect(new TargetService(db).list(original.id)).toHaveLength(2);

		// Failing extension hook rolls back the entire transaction atomically
		expect(() =>
			service.freshStart(
				userId,
				original.id,
				{
					name: "Should Roll Back",
					month: "2026-04",
					mode: "forecast",
				},
				{
					afterClone: () => {
						throw new Error("Hook failure");
					},
				},
			),
		).toThrow("Hook failure");
		expect(
			db
				.select()
				.from(schema.budget)
				.where(eq(schema.budget.name, "Should Roll Back"))
				.all(),
		).toHaveLength(0);
	});

	it("forecast → zero_based freshStart drops income groups, auto-creates 1:1 linked CC payment categories for open credit cards, routes cash opening balances to Ready to Assign, and remaps payees/schedules", () => {
		const original = service.create(userId, {
			name: "Forecast To ZB",
			currency: "CAD",
			mode: "forecast",
			timezone: "America/Toronto",
		});
		db.insert(schema.financialAccount)
			.values([
				{
					id: "f2z-checking",
					budgetId: original.id,
					name: "Checking",
					type: "checking",
					onBudget: true,
					sortOrder: 0,
				},
				{
					id: "f2z-savings",
					budgetId: original.id,
					name: "Savings",
					type: "savings",
					onBudget: true,
					sortOrder: 1,
				},
				{
					id: "f2z-sapphire",
					budgetId: original.id,
					name: "Sapphire",
					type: "credit_card",
					onBudget: true,
					sortOrder: 2,
				},
				{
					id: "f2z-amex",
					budgetId: original.id,
					name: "Amex",
					type: "credit_card",
					onBudget: true,
					sortOrder: 3,
				},
				{
					id: "f2z-closed-card",
					budgetId: original.id,
					name: "Closed Card",
					type: "credit_card",
					onBudget: true,
					closed: true,
					sortOrder: 4,
				},
				{
					id: "f2z-tracking",
					budgetId: original.id,
					name: "House",
					type: "real_estate",
					onBudget: false,
					sortOrder: 5,
				},
			])
			.run();
		db.insert(schema.categoryGroup)
			.values([
				{
					id: "f2z-income-group",
					budgetId: original.id,
					name: "Income",
					kind: "income",
					sortOrder: 0,
				},
				{
					id: "f2z-expense-group",
					budgetId: original.id,
					name: "Everyday",
					kind: "expense",
					sortOrder: 1,
				},
			])
			.run();
		db.insert(schema.category)
			.values([
				{
					id: "f2z-paycheck",
					groupId: "f2z-income-group",
					name: "Paycheck",
					sortOrder: 0,
				},
				{
					id: "f2z-groceries",
					groupId: "f2z-expense-group",
					name: "Groceries",
					sortOrder: 0,
					isHidden: true,
					notes: "Organic",
				},
			])
			.run();
		db.insert(schema.payee)
			.values([
				{
					id: "f2z-employer",
					budgetId: original.id,
					name: "Employer",
					autoCategoryId: "f2z-paycheck",
				},
				{
					id: "f2z-costco",
					budgetId: original.id,
					name: "Costco",
					autoCategoryId: "f2z-groceries",
					autoCategoryMode: "off",
				},
			])
			.run();
		db.insert(schema.scheduledTransaction)
			.values([
				{
					id: "f2z-sched-pay",
					accountId: "f2z-checking",
					frequency: "biweekly",
					nextDate: "2026-04-15",
					amount: 250000,
					payeeId: "f2z-employer",
					categoryId: "f2z-paycheck",
					memo: "Biweekly pay",
				},
				{
					id: "f2z-sched-groc",
					accountId: "f2z-sapphire",
					frequency: "weekly",
					nextDate: "2026-04-07",
					amount: -15000,
					payeeId: "f2z-costco",
					categoryId: "f2z-groceries",
					memo: "Weekly run",
				},
			])
			.run();
		db.insert(schema.importMapping)
			.values({
				id: "f2z-mapping",
				budgetId: original.id,
				name: "TD CSV",
				fileType: "csv",
				columnMap: { date: "Date", amount: "Amount" },
			})
			.run();
		db.insert(schema.transaction)
			.values([
				{
					id: "f2z-tx-checking",
					accountId: "f2z-checking",
					date: "2026-03-01",
					amount: 400000,
					cleared: true,
				},
				{
					id: "f2z-tx-savings",
					accountId: "f2z-savings",
					date: "2026-03-01",
					amount: 100000,
					cleared: true,
				},
				{
					id: "f2z-tx-sapphire",
					accountId: "f2z-sapphire",
					date: "2026-03-02",
					amount: -75000,
					cleared: true,
				},
				{
					id: "f2z-tx-amex",
					accountId: "f2z-amex",
					date: "2026-03-03",
					amount: -25000,
					cleared: true,
				},
				{
					id: "f2z-tx-house",
					accountId: "f2z-tracking",
					date: "2026-03-04",
					amount: 30000000,
					cleared: true,
				},
			])
			.run();

		const copy = service.freshStart(userId, original.id, {
			name: "Converted ZB",
			month: "2026-04",
			mode: "zero_based",
		});

		expect(copy).toMatchObject({
			name: "Converted ZB",
			currency: "CAD",
			mode: "zero_based",
			timezone: "America/Toronto",
		});

		const copiedAccounts = db
			.select()
			.from(schema.financialAccount)
			.where(eq(schema.financialAccount.budgetId, copy.id))
			.all();
		const accountsByName = Object.fromEntries(
			copiedAccounts.map((a) => [a.name, a]),
		);
		expect(Object.keys(accountsByName).sort()).toEqual([
			"Amex",
			"Checking",
			"House",
			"Sapphire",
			"Savings",
		]);

		const groups = new CategoryService(db).listGroupsWithCategories(copy.id);
		expect(groups.map((g) => ({ name: g.name, kind: g.kind }))).toEqual([
			{ name: "Everyday", kind: "expense" },
			{ name: "Credit Card Payments", kind: "cc_payment" },
		]);
		expect(groups.some((g) => g.kind === "income")).toBe(false);

		const groceries = groups[0].categories[0];
		expect(groceries).toMatchObject({
			name: "Groceries",
			isHidden: true,
			notes: "Organic",
			linkedAccountId: null,
		});

		// 1:1 linked Credit Card Payment Categories for open credit cards only
		expect(
			groups[1].categories.map((c) => ({
				name: c.name,
				linkedAccountId: c.linkedAccountId,
			})),
		).toEqual([
			{ name: "Sapphire", linkedAccountId: accountsByName.Sapphire.id },
			{ name: "Amex", linkedAccountId: accountsByName.Amex.id },
		]);

		// Positive cash opening balances (Checking 400000 + Savings 100000) route to Ready to Assign
		expect(
			new BudgetGridService(db).getGridData(copy.id, "2026-04").readyToAssign,
		).toBe(500000);

		// Payees remapped (income category cleared, expense category preserved)
		const copiedPayees = db
			.select()
			.from(schema.payee)
			.where(eq(schema.payee.budgetId, copy.id))
			.all();
		const payeesByName = Object.fromEntries(
			copiedPayees.map((p) => [p.name, p]),
		);
		expect(payeesByName.Employer).toMatchObject({
			autoCategoryId: null,
			autoCategoryMode: "auto_learn",
		});
		expect(payeesByName.Costco).toMatchObject({
			autoCategoryId: groceries.id,
			autoCategoryMode: "off",
		});

		// Schedules remapped (income category cleared, expense category preserved)
		const copiedSchedules = db
			.select({ schedule: schema.scheduledTransaction })
			.from(schema.scheduledTransaction)
			.innerJoin(
				schema.financialAccount,
				eq(schema.scheduledTransaction.accountId, schema.financialAccount.id),
			)
			.where(eq(schema.financialAccount.budgetId, copy.id))
			.all()
			.map((r) => r.schedule);
		expect(copiedSchedules).toHaveLength(2);
		expect(copiedSchedules).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					memo: "Biweekly pay",
					accountId: accountsByName.Checking.id,
					payeeId: payeesByName.Employer.id,
					categoryId: null,
				}),
				expect.objectContaining({
					memo: "Weekly run",
					accountId: accountsByName.Sapphire.id,
					payeeId: payeesByName.Costco.id,
					categoryId: groceries.id,
				}),
			]),
		);

		// Import mappings cloned
		expect(
			db
				.select()
				.from(schema.importMapping)
				.where(eq(schema.importMapping.budgetId, copy.id))
				.all(),
		).toHaveLength(1);

		// Source Forecast budget untouched
		const sourceGroups = new CategoryService(db).listGroupsWithCategories(
			original.id,
		);
		expect(sourceGroups.map((g) => ({ name: g.name, kind: g.kind }))).toEqual([
			{ name: "Income", kind: "income" },
			{ name: "Everyday", kind: "expense" },
		]);

		// Forecast → Zero-Based with NO open credit cards creates no empty cc_payment group
		const noCardForecast = service.create(userId, {
			name: "Cash Only Forecast",
			mode: "forecast",
			template: "standard",
		});
		const cashOnlyCopy = service.freshStart(userId, noCardForecast.id, {
			name: "Cash Only ZB",
			month: "2026-04",
			mode: "zero_based",
		});
		const cashOnlyGroups = new CategoryService(db).listGroupsWithCategories(
			cashOnlyCopy.id,
		);
		expect(cashOnlyGroups.some((g) => g.kind === "cc_payment")).toBe(false);
		expect(cashOnlyGroups.some((g) => g.kind === "income")).toBe(false);
		expect(cashOnlyGroups.map((g) => g.name)).toEqual([
			"Bills & Housing",
			"Everyday Spending",
			"Non-Monthly & Sinking Funds",
		]);
	});

	it("persists mode and timezone on create and returns them in list and detail queries", () => {
		const defaultBudget = service.create(userId, { name: "Default Budget" });
		expect(defaultBudget).toMatchObject({
			mode: "zero_based",
			timezone: "UTC",
		});

		const forecastBudget = service.create(userId, {
			name: "Forecast Budget",
			mode: "forecast",
			timezone: "America/New_York",
		});
		expect(forecastBudget).toMatchObject({
			mode: "forecast",
			timezone: "America/New_York",
		});
		expect(service.getById(forecastBudget.id)).toMatchObject({
			mode: "forecast",
			timezone: "America/New_York",
		});
		expect(service.listForUser(userId)).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					id: defaultBudget.id,
					mode: "zero_based",
					timezone: "UTC",
				}),
				expect.objectContaining({
					id: forecastBudget.id,
					mode: "forecast",
					timezone: "America/New_York",
				}),
			]),
		);
	});

	it("rejects invalid budget mode and invalid IANA timezones with 400", () => {
		expect(() =>
			service.create(userId, {
				name: "Bad Mode",
				mode: "envelope" as never,
			}),
		).toThrow(expect.objectContaining({ status: 400 }));

		for (const timezone of [
			"",
			"Mars/Olympus",
			"+05:00",
			"EST",
			" America/New_York ",
		]) {
			expect(() =>
				service.create(userId, { name: "Bad TZ", timezone }),
			).toThrow(expect.objectContaining({ status: 400 }));
		}

		expect(service.listForUser(userId)).toHaveLength(0);
	});

	it("seeds the Forecast Mode starter hierarchy with an income group and only expense groups in Zero-Based Mode", () => {
		const categories = new CategoryService(db);
		const zeroBased = service.create(userId, {
			name: "ZB Standard",
			mode: "zero_based",
			template: "standard",
		});
		const forecast = service.create(userId, {
			name: "Forecast Standard",
			mode: "forecast",
			template: "standard",
		});
		const forecastBlank = service.create(userId, {
			name: "Forecast Blank",
			mode: "forecast",
			template: "blank",
		});

		expect(categories.listGroupsWithCategories(forecastBlank.id)).toEqual([]);
		expect(
			categories
				.listGroupsWithCategories(zeroBased.id)
				.map(({ name, kind }) => ({ name, kind })),
		).toEqual([
			{ name: "Bills", kind: "expense" },
			{ name: "Everyday", kind: "expense" },
			{ name: "Savings", kind: "expense" },
		]);
		expect(
			categories.listGroupsWithCategories(forecast.id).map((group) => ({
				name: group.name,
				kind: group.kind,
				sortOrder: group.sortOrder,
				categories: group.categories.map(({ name, sortOrder }) => [
					name,
					sortOrder,
				]),
			})),
		).toEqual([
			{
				name: "Income",
				kind: "income",
				sortOrder: 0,
				categories: [
					["Paycheck", 0],
					["Interest & Dividends", 1],
					["Other Income", 2],
				],
			},
			{
				name: "Bills & Housing",
				kind: "expense",
				sortOrder: 1,
				categories: [
					["Rent/Mortgage", 0],
					["Utilities", 1],
					["Internet", 2],
					["Phone", 3],
				],
			},
			{
				name: "Everyday Spending",
				kind: "expense",
				sortOrder: 2,
				categories: [
					["Groceries", 0],
					["Dining Out", 1],
					["Transportation", 2],
					["Household", 3],
				],
			},
			{
				name: "Non-Monthly & Sinking Funds",
				kind: "expense",
				sortOrder: 3,
				categories: [
					["Emergency Fund", 0],
					["Vacation", 1],
					["Tech/Home", 2],
				],
			},
		]);
	});

	it("rejects mutating mode on an existing budget with 422 for every role without modifying stored state", () => {
		const created = service.create(userId, {
			name: "Locked Mode",
			mode: "zero_based",
			timezone: "UTC",
		});

		for (const role of ["owner", "editor", "viewer"] as const) {
			for (const attemptedMode of ["forecast", "zero_based", "invalid"]) {
				expect(() =>
					service.update(
						created.id,
						{ name: "Renamed", mode: attemptedMode },
						role,
					),
				).toThrow(expect.objectContaining({ status: 422 }));
			}
		}

		expect(service.getById(created.id)).toMatchObject({
			name: "Locked Mode",
			mode: "zero_based",
			timezone: "UTC",
		});
	});

	it("allows only owners to update timezone with IANA validation while preserving editor name and currency updates", () => {
		const created = service.create(userId, {
			name: "Household",
			currency: "USD",
			timezone: "UTC",
		});

		service.update(created.id, { timezone: "America/Chicago" }, "owner");
		expect(service.getById(created.id)?.timezone).toBe("America/Chicago");

		for (const invalidTimezone of [
			"",
			"Mars/Olympus",
			"+02:00",
			"EST",
			" America/Chicago ",
		]) {
			expect(() =>
				service.update(created.id, { timezone: invalidTimezone }, "owner"),
			).toThrow(expect.objectContaining({ status: 400 }));
		}
		expect(service.getById(created.id)?.timezone).toBe("America/Chicago");

		for (const role of ["editor", "viewer"] as const) {
			expect(() =>
				service.update(
					created.id,
					{ name: "Blocked", timezone: "Europe/London" },
					role,
				),
			).toThrow(expect.objectContaining({ status: 403 }));
			expect(() =>
				service.update(created.id, { timezone: "Mars/Olympus" }, role),
			).toThrow(expect.objectContaining({ status: 403 }));
		}

		expect(() =>
			service.update(created.id, { name: "Viewer Edit" }, "viewer"),
		).toThrow(expect.objectContaining({ status: 403 }));

		service.update(
			created.id,
			{ name: "Editor Renamed", currency: "EUR" },
			"editor",
		);
		expect(service.getById(created.id)).toMatchObject({
			name: "Editor Renamed",
			currency: "EUR",
			timezone: "America/Chicago",
		});
	});

	it("seeds starter tags for every new budget regardless of mode or template", () => {
		const configs = [
			{
				name: "ZB Blank",
				mode: "zero_based" as const,
				template: "blank" as const,
			},
			{
				name: "ZB Standard",
				mode: "zero_based" as const,
				template: "standard" as const,
			},
			{
				name: "Forecast Blank",
				mode: "forecast" as const,
				template: "blank" as const,
			},
			{
				name: "Forecast Standard",
				mode: "forecast" as const,
				template: "standard" as const,
			},
		];

		for (const config of configs) {
			const created = service.create(userId, config);
			const seeded = db
				.select({
					name: schema.tag.name,
					color: schema.tag.color,
					isArchived: schema.tag.isArchived,
					sortOrder: schema.tag.sortOrder,
				})
				.from(schema.tag)
				.where(eq(schema.tag.budgetId, created.id))
				.all()
				.sort((a, b) => a.sortOrder - b.sortOrder);

			expect(seeded).toEqual([
				{ name: "Tax", color: "purple", isArchived: false, sortOrder: 0 },
				{ name: "Reimburse", color: "blue", isArchived: false, sortOrder: 1 },
				{ name: "Business", color: "teal", isArchived: false, sortOrder: 2 },
				{
					name: "Needs Follow-Up",
					color: "orange",
					isArchived: false,
					sortOrder: 3,
				},
			]);
		}
	});

	it("freshStart clones tags preserving color, sortOrder, and isArchived without re-seeding starter tags", () => {
		const source = service.create(userId, {
			name: "Tag Source",
			mode: "zero_based",
		});
		// Replace starter tags with a customized set (including an archived tag and non-contiguous sortOrder)
		db.delete(schema.tag).where(eq(schema.tag.budgetId, source.id)).run();
		db.insert(schema.tag)
			.values([
				{
					id: "src-tag-b",
					budgetId: source.id,
					name: "Vacation",
					color: "green",
					isArchived: false,
					sortOrder: 5,
				},
				{
					id: "src-tag-a",
					budgetId: source.id,
					name: "Old Project",
					color: "red",
					isArchived: true,
					sortOrder: 1,
				},
			])
			.run();
		db.insert(schema.financialAccount)
			.values({
				id: "tag-src-acct",
				budgetId: source.id,
				name: "Checking",
				type: "checking",
			})
			.run();
		db.insert(schema.scheduledTransaction)
			.values([
				{
					id: "tag-src-sched",
					accountId: "tag-src-acct",
					frequency: "monthly",
					nextDate: "2026-05-01",
					amount: -5000,
				},
				{
					id: "tag-src-sched-ended",
					accountId: "tag-src-acct",
					frequency: "monthly",
					nextDate: "2026-03-01",
					endDate: "2026-03-31",
					amount: -1000,
				},
			])
			.run();
		db.insert(schema.scheduledTransactionTag)
			.values([
				{ scheduledTransactionId: "tag-src-sched", tagId: "src-tag-a" },
				{ scheduledTransactionId: "tag-src-sched", tagId: "src-tag-b" },
				{ scheduledTransactionId: "tag-src-sched-ended", tagId: "src-tag-b" },
			])
			.run();

		let capturedTagIds: ReadonlyMap<string, string> | undefined;
		let capturedScheduleIds: ReadonlyMap<string, string> | undefined;

		const copy = service.freshStart(
			userId,
			source.id,
			{
				name: "Tag Fresh Forecast",
				month: "2026-04",
				mode: "forecast",
			},
			{
				afterClone: (ctx) => {
					capturedTagIds = ctx.tagIds;
					capturedScheduleIds = ctx.scheduledTransactionIds;
				},
			},
		);

		const clonedTags = db
			.select()
			.from(schema.tag)
			.where(eq(schema.tag.budgetId, copy.id))
			.all()
			.sort((a, b) => a.sortOrder - b.sortOrder);

		expect(
			clonedTags.map(({ name, color, isArchived, sortOrder }) => ({
				name,
				color,
				isArchived,
				sortOrder,
			})),
		).toEqual([
			{
				name: "Old Project",
				color: "red",
				isArchived: true,
				sortOrder: 1,
			},
			{
				name: "Vacation",
				color: "green",
				isArchived: false,
				sortOrder: 5,
			},
		]);
		expect(clonedTags.map((t) => t.id)).not.toContain("src-tag-a");
		expect(clonedTags.map((t) => t.id)).not.toContain("src-tag-b");
		expect(capturedTagIds?.get("src-tag-a")).toBe(clonedTags[0].id);
		expect(capturedTagIds?.get("src-tag-b")).toBe(clonedTags[1].id);
		expect(capturedScheduleIds?.has("tag-src-sched")).toBe(true);
		expect(capturedScheduleIds?.has("tag-src-sched-ended")).toBe(false);

		const clonedScheduleId = capturedScheduleIds?.get(
			"tag-src-sched",
		) as string;
		const clonedScheduleTags = db
			.select()
			.from(schema.scheduledTransactionTag)
			.where(
				eq(
					schema.scheduledTransactionTag.scheduledTransactionId,
					clonedScheduleId,
				),
			)
			.all()
			.map((row) => row.tagId)
			.sort();
		expect(clonedScheduleTags).toEqual(
			[clonedTags[0].id, clonedTags[1].id].sort(),
		);

		// Source budget tags and scheduled transaction tags remain untouched
		const sourceTags = db
			.select()
			.from(schema.tag)
			.where(eq(schema.tag.budgetId, source.id))
			.all();
		expect(sourceTags).toHaveLength(2);
		expect(
			db
				.select()
				.from(schema.scheduledTransactionTag)
				.where(
					eq(
						schema.scheduledTransactionTag.scheduledTransactionId,
						"tag-src-sched",
					),
				)
				.all(),
		).toHaveLength(2);
	});

	it.each(["forecast", "zero_based"] as const)(
		"Fresh Start into %s remaps Active transfer schedules with open accounts",
		(mode) => {
			const original = service.create(userId, {
				name: "Investments",
				mode: "forecast",
			});
			const accounts = new AccountService(db);
			const source = accounts.create(original.id, {
				name: "Checking",
				type: "checking",
			});
			const destination = accounts.create(original.id, {
				name: "Brokerage",
				type: "other_asset",
			});
			const closed = accounts.create(original.id, {
				name: "Old brokerage",
				type: "other_asset",
			});
			const categories = new CategoryService(db);
			const group = categories.createGroup(original.id, { name: "Saving" });
			const category = categories.createCategory(original.id, group.id, {
				name: "Investing",
			});
			const tag = new TagService(db).create(original.id, {
				name: "Sweep",
				color: "teal",
			});
			const scheduled = new ScheduledTransactionService(db);
			const draft = {
				accountId: source.id,
				transferAccountId: destination.id,
				frequency: "monthly",
				nextDate: "2026-04-07",
				amount: -500,
			} as const;
			const valid = scheduled.create(original.id, {
				...draft,
				categoryId: category.id,
				memo: "Categorized",
				tagIds: [tag.id],
			});
			const uncategorized = scheduled.create(original.id, {
				...draft,
				memo: "Uncategorized",
			});
			const toClosed = scheduled.create(original.id, {
				...draft,
				memo: "To closed account",
				transferAccountId: closed.id,
			});
			const paused = scheduled.create(original.id, {
				...draft,
				memo: "Paused",
				status: "paused",
			});
			accounts.update(original.id, closed.id, { closed: true });

			const clone = service.freshStart(userId, original.id, {
				name: "New Investments",
				month: "2026-04",
				mode,
			});
			const clonedAccounts = accounts.list(clone.id);
			const clonedSource = clonedAccounts.find(
				({ name }) => name === source.name,
			)?.id;
			const clonedDestination = clonedAccounts.find(
				({ name }) => name === destination.name,
			)?.id;
			expect(clonedSource).not.toBe(source.id);
			expect(clonedDestination).not.toBe(destination.id);
			const clones = scheduled.list(clone.id);
			expect(clones).toHaveLength(2);
			expect(clones).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						memo: "Categorized",
						accountId: clonedSource,
						transferAccountId: clonedDestination,
						transferAccountName: "Brokerage",
						status: "active",
						categoryName: "Investing",
						tags: [expect.objectContaining({ name: "Sweep" })],
					}),
					expect.objectContaining({
						memo: "Uncategorized",
						accountId: clonedSource,
						transferAccountId: clonedDestination,
						categoryId: null,
						status: mode === "zero_based" ? "paused" : "active",
					}),
				]),
			);
			const originalSchedules = scheduled.list(original.id);
			expect(originalSchedules).toHaveLength(4);
			expect(originalSchedules).toEqual(
				expect.arrayContaining([valid, uncategorized, toClosed, paused]),
			);
		},
	);

	it.each(["forecast", "zero_based"] as const)(
		"Fresh Start into %s remaps Active split templates and preserves transfer requirements",
		(mode) => {
			const original = service.create(userId, {
				name: "Paychecks",
				mode: "forecast",
			});
			const accounts = new AccountService(db);
			const source = accounts.create(original.id, {
				name: "Checking",
				type: "checking",
			});
			const target = accounts.create(original.id, {
				name: "Retirement",
				type: "other_asset",
			});
			const closed = accounts.create(original.id, {
				name: "Old Retirement",
				type: "other_asset",
			});
			const categories = new CategoryService(db);
			const categoryGroup = categories.createGroup(original.id, {
				name: "Payroll",
			});
			const category = categories.createCategory(
				original.id,
				categoryGroup.id,
				{ name: "Taxes" },
			);
			const payees = new PayeeService(db);
			const payee = payees.create(
				original.id,
				{ name: "Tax Service" },
				"owner",
			);
			const tags = new TagService(db);
			const tag = tags.create(original.id, { name: "Payroll" });
			const schedules = new ScheduledTransactionService(db);
			const draft = {
				accountId: source.id,
				amount: 5000,
				frequency: "monthly",
				nextDate: "2026-04-07",
			} as const;
			const active = schedules.create(original.id, {
				...draft,
				memo: "Active",
				splits: [
					{ amount: 8000, memo: "Gross pay" },
					{
						amount: -1000,
						categoryId: category.id,
						payeeId: payee.id,
						tagIds: [tag.id],
					},
					{
						amount: -2000,
						categoryId: category.id,
						transferAccountId: target.id,
						tagIds: [tag.id],
					},
				],
			});
			schedules.create(original.id, {
				...draft,
				memo: "Needs category",
				splits: [{ amount: 5000, transferAccountId: target.id }],
			});
			schedules.create(original.id, {
				...draft,
				status: "paused",
				splits: [{ amount: 5000, transferAccountId: target.id }],
			});
			schedules.create(original.id, {
				...draft,
				status: "ended",
				splits: [{ amount: 5000, transferAccountId: target.id }],
			});
			schedules.create(original.id, {
				...draft,
				memo: "Closed",
				splits: [{ amount: 5000, transferAccountId: closed.id }],
			});
			accounts.update(original.id, closed.id, { closed: true });
			const fresh = service.freshStart(userId, original.id, {
				name: "Fresh Paychecks",
				month: "2026-04",
				mode,
			});
			const clonedDestination = accounts
				.list(fresh.id)
				.find(({ name }) => name === target.name)?.id;
			const clonedCategory = categories
				.listGroupsWithCategories(fresh.id)
				.flatMap(({ categories }) => categories)
				.find(({ name }) => name === category.name)?.id;
			const clonedPayee = payees
				.list(fresh.id)
				.find(({ name }) => name === payee.name)?.id;
			const clonedTag = tags
				.list(fresh.id)
				.find(({ name }) => name === tag.name)?.id;
			expect([
				clonedDestination,
				clonedCategory,
				clonedPayee,
				clonedTag,
			]).toEqual(Array(4).fill(expect.any(String)));
			const cloned = schedules.list(fresh.id);
			expect(cloned).toHaveLength(2);
			expect(cloned.find(({ memo }) => memo === "Active")).toMatchObject({
				status: "active",
				splits: [
					{ amount: 8000, memo: "Gross pay" },
					{
						amount: -1000,
						categoryId: clonedCategory,
						payeeId: clonedPayee,
						tags: [{ id: clonedTag }],
					},
					{
						amount: -2000,
						categoryId: clonedCategory,
						transferAccountId: clonedDestination,
						tags: [{ id: clonedTag }],
					},
				],
			});
			expect(
				cloned.find(({ memo }) => memo === "Needs category"),
			).toMatchObject({
				status: mode === "zero_based" ? "paused" : "active",
				splits: [{ transferAccountId: clonedDestination, categoryId: null }],
			});
			expect(schedules.list(original.id)).toContainEqual(active);
		},
	);

	it("Fresh Start carries over open typed Tracking Accounts with their subtypes and notes intact while excluding closed Tracking Accounts", () => {
		const original = service.create(userId, {
			name: "Wealth Plan",
			currency: "USD",
			mode: "zero_based",
		});
		db.insert(schema.financialAccount)
			.values([
				{
					id: "fs-home",
					budgetId: original.id,
					name: "Primary Home",
					type: "real_estate",
					onBudget: false,
					notes: "123 Oak St, appraised 2026",
					sortOrder: 0,
				},
				{
					id: "fs-car",
					budgetId: original.id,
					name: "SUV",
					type: "vehicle",
					onBudget: false,
					notes: "2024 Outback",
					sortOrder: 1,
				},
				{
					id: "fs-art",
					budgetId: original.id,
					name: "Collectibles",
					type: "valuable",
					onBudget: false,
					notes: null,
					sortOrder: 2,
				},
				{
					id: "fs-loan",
					budgetId: original.id,
					name: "Family Loan",
					type: "other_liability",
					onBudget: false,
					notes: "0% interest",
					sortOrder: 3,
				},
				{
					id: "fs-closed-tracking",
					budgetId: original.id,
					name: "Sold Boat",
					type: "vehicle",
					onBudget: false,
					closed: true,
					notes: "Sold in 2025",
					sortOrder: 4,
				},
			])
			.run();
		db.insert(schema.transaction)
			.values([
				{
					id: "tx-fs-home",
					accountId: "fs-home",
					date: "2026-01-01",
					amount: 50000000,
				},
				{
					id: "tx-fs-loan",
					accountId: "fs-loan",
					date: "2026-01-01",
					amount: -1000000,
				},
			])
			.run();

		const fresh = service.freshStart(userId, original.id, {
			name: "Wealth Plan 2026",
			month: "2026-05",
			mode: "forecast",
		});

		const carriedAccounts = db
			.select()
			.from(schema.financialAccount)
			.where(eq(schema.financialAccount.budgetId, fresh.id))
			.orderBy(asc(schema.financialAccount.sortOrder))
			.all();
		expect(
			carriedAccounts.map((acc) => ({
				name: acc.name,
				type: acc.type,
				onBudget: acc.onBudget,
				notes: acc.notes,
			})),
		).toEqual([
			{
				name: "Primary Home",
				type: "real_estate",
				onBudget: false,
				notes: "123 Oak St, appraised 2026",
			},
			{
				name: "SUV",
				type: "vehicle",
				onBudget: false,
				notes: "2024 Outback",
			},
			{
				name: "Collectibles",
				type: "valuable",
				onBudget: false,
				notes: null,
			},
			{
				name: "Family Loan",
				type: "other_liability",
				onBudget: false,
				notes: "0% interest",
			},
		]);
	});

	it("Fresh Start does not copy historical Account Balance Snapshots and starts snapshots fresh from the new opening date", () => {
		const original = service.create(userId, {
			name: "Historical Wealth",
			currency: "USD",
			mode: "zero_based",
		});
		db.insert(schema.financialAccount)
			.values([
				{
					id: "fs-snap-home",
					budgetId: original.id,
					name: "Primary Home",
					type: "real_estate",
					onBudget: false,
					sortOrder: 0,
				},
				{
					id: "fs-snap-checking",
					budgetId: original.id,
					name: "Checking",
					type: "checking",
					onBudget: true,
					sortOrder: 1,
				},
			])
			.run();
		db.insert(schema.accountBalanceSnapshot)
			.values([
				{
					id: "hist-snap-1",
					accountId: "fs-snap-home",
					date: "2025-12-31",
					balance: 48000000,
					source: "csv",
				},
				{
					id: "hist-snap-2",
					accountId: "fs-snap-home",
					date: "2026-03-31",
					balance: 49500000,
					source: "manual",
				},
				{
					id: "hist-snap-3",
					accountId: "fs-snap-checking",
					date: "2026-03-31",
					balance: 250000,
					source: "sync",
				},
			])
			.run();

		const fresh = service.freshStart(userId, original.id, {
			name: "Fresh 2026",
			month: "2026-06",
			mode: "forecast",
		});

		const carriedAccounts = db
			.select()
			.from(schema.financialAccount)
			.where(eq(schema.financialAccount.budgetId, fresh.id))
			.all();
		expect(carriedAccounts).toHaveLength(2);

		// No historical snapshots copied onto any account in the new Fresh Start budget
		const copiedSnapshots = db
			.select({ snapshot: schema.accountBalanceSnapshot })
			.from(schema.accountBalanceSnapshot)
			.innerJoin(
				schema.financialAccount,
				eq(schema.accountBalanceSnapshot.accountId, schema.financialAccount.id),
			)
			.where(eq(schema.financialAccount.budgetId, fresh.id))
			.all();
		expect(copiedSnapshots).toEqual([]);

		// Source budget historical snapshots remain untouched
		const sourceSnapshots = db
			.select({ snapshot: schema.accountBalanceSnapshot })
			.from(schema.accountBalanceSnapshot)
			.innerJoin(
				schema.financialAccount,
				eq(schema.accountBalanceSnapshot.accountId, schema.financialAccount.id),
			)
			.where(eq(schema.financialAccount.budgetId, original.id))
			.all();
		expect(sourceSnapshots).toHaveLength(3);

		// New snapshots can be recorded cleanly starting fresh from the new opening date
		const freshHome = carriedAccounts.find((a) => a.name === "Primary Home");
		expect(freshHome).toBeDefined();
		if (!freshHome) return;
		db.insert(schema.accountBalanceSnapshot)
			.values({
				id: "fresh-opening-snap",
				accountId: freshHome.id,
				date: "2026-06-01",
				balance: 50000000,
				source: "manual",
			})
			.run();
		const freshHomeSnapshots = db
			.select()
			.from(schema.accountBalanceSnapshot)
			.where(eq(schema.accountBalanceSnapshot.accountId, freshHome.id))
			.all();
		expect(freshHomeSnapshots).toHaveLength(1);
		expect(freshHomeSnapshots[0]).toMatchObject({
			date: "2026-06-01",
			balance: 50000000,
			source: "manual",
		});
	});
});

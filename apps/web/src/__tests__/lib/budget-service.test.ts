import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { generateId } from "@/lib/id";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { createTestDb } from "../test-utils";

describe("BudgetService", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let service: BudgetService;
	let userId: string;

	beforeEach(() => {
		db = createTestDb();
		service = new BudgetService(db);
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
		service.update(created.id, { name: "New Name" });
		const updated = service.getById(created.id);
		expect(updated?.name).toBe("New Name");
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
		service.update(created.id, { name: "Updated", currency: "KWD" });
		expect(() =>
			service.update(created.id, { name: "Invalid", currency: "usd" }),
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
					type: "tracking",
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
				type: "debt_payoff",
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
		const [payment, closedPayment] = groups[0].categories;
		expect(payment).toMatchObject({
			name: "Card",
			linkedAccountId: accountsByName.Card.id,
			sortOrder: 4,
			isHidden: true,
			notes: "Pay in full",
		});
		expect(payment.id).not.toBe("payment");
		expect(closedPayment.linkedAccountId).toBeNull();
		expect(
			db
				.select()
				.from(schema.target)
				.where(eq(schema.target.categoryId, payment.id))
				.get(),
		).toMatchObject({
			type: "debt_payoff",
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
		expect(service.getById(original.id)).toEqual(original);
		expect(db.select().from(schema.monthlyBudget).all()).toHaveLength(1);
		expect(
			db
				.select()
				.from(schema.transaction)
				.where(eq(schema.transaction.entryKind, "normal"))
				.all(),
		).toHaveLength(5);
	});

	it("rejects a fresh start by an editor and rejects invalid months atomically", () => {
		const original = service.create(userId, { name: "Original" });
		db.insert(schema.user)
			.values({
				id: "editor",
				name: "Editor",
				email: "editor@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		db.insert(schema.budgetMember)
			.values({
				id: "editor-membership",
				budgetId: original.id,
				userId: "editor",
				role: "editor",
			})
			.run();
		expect(() =>
			service.freshStart("editor", original.id, {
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
		expect(db.select().from(schema.budget).all()).toEqual([original]);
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
});

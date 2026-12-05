import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { UpsertTargetInput } from "@/lib/contracts/planning";
import { AutoAssignService } from "@/lib/services/auto-assign-service";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { BudgetService } from "@/lib/services/budget-service";
import { TargetService } from "@/lib/services/target-service";
import { createTestDb } from "../test-utils";

describe("TargetService", () => {
	let db: ReturnType<typeof createTestDb>;
	let service: TargetService;
	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({
				id: "u",
				name: "User",
				email: "u@example.com",
				emailVerified: false,
			})
			.run();
		db.insert(schema.budget)
			.values([
				{ id: "b", name: "Budget", createdBy: "u" },
				{ id: "other", name: "Other", createdBy: "u" },
			])
			.run();
		db.insert(schema.categoryGroup)
			.values({ id: "g", budgetId: "b", name: "Group" })
			.run();
		db.insert(schema.category)
			.values({ id: "c", groupId: "g", name: "Category" })
			.run();
		service = new TargetService(db);
	});
	it("snoozes only the viewed month without changing the Target or its baseline", () => {
		const original = service.upsert("b", "c", {
			cadence: "monthly",
			rolloverBehavior: "set_aside",
			amount: 1000,
		});
		const grid = new BudgetGridService(db);
		const autoAssign = new AutoAssignService(db);
		const plan = (month: string) =>
			grid.getGridData("b", month).groups[0].categories[0].plan;

		service.setSnoozed("b", "c", "2026-03", true, "editor");
		new TargetService(db).setSnoozed("b", "c", "2026-03", true, "owner");
		expect(grid.getGridData("b", "2026-03").groups[0].categories).toHaveLength(
			1,
		);
		expect(() =>
			service.setSnoozed("other", "c", "2026-03", false, "editor"),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(plan("2026-03")).toMatchObject({
			targetSnoozed: true,
			targetProgress: { baseline: 1000, shortfall: 1000 },
			needed: 0,
			status: "none",
		});
		expect(plan("2026-04")).toMatchObject({
			targetSnoozed: false,
			needed: 1000,
			status: "underfunded",
		});
		expect(
			autoAssign.preview("b", "2026-03", "underfunded", ["c"]).items,
		).toEqual([]);
		expect(
			autoAssign.preview("b", "2026-04", "underfunded", ["c"]).totalChange,
		).toBe(1000);

		service.setSnoozed("b", "c", "2026-04", true, "owner");
		service.setSnoozed("b", "c", "2026-03", false, "editor");
		expect(plan("2026-03")).toMatchObject({
			targetSnoozed: false,
			needed: 1000,
		});
		expect(plan("2026-04")).toMatchObject({ targetSnoozed: true, needed: 0 });
		expect(service.list("b")).toEqual([original]);
	});

	it("preserves scheduled funding and negative Available when a Target is snoozed", () => {
		const month = "2026-03";
		db.insert(schema.financialAccount)
			.values({ id: "bank", budgetId: "b", name: "Checking", type: "checking" })
			.run();
		db.insert(schema.transaction)
			.values({
				id: "income",
				accountId: "bank",
				date: "2026-03-01",
				amount: 2000,
			})
			.run();
		db.insert(schema.monthlyBudget)
			.values({ id: "assignment", categoryId: "c", month, assigned: 200 })
			.run();
		db.insert(schema.scheduledTransaction)
			.values({
				id: "bill",
				accountId: "bank",
				categoryId: "c",
				nextDate: "2026-03-21",
				frequency: "once",
				amount: -500,
			})
			.run();
		service.upsert("b", "c", {
			cadence: "monthly",
			rolloverBehavior: "set_aside",
			amount: 1500,
		});
		const grid = new BudgetGridService(db);
		const autoAssign = new AutoAssignService(db);
		const category = () => grid.getGridData("b", month).groups[0].categories[0];

		expect(autoAssign.preview("b", month, "underfunded").totalChange).toBe(
			1300,
		);
		service.setSnoozed("b", "c", month, true, "editor");
		expect(category()).toMatchObject({
			available: 200,
			plan: { needed: 300, status: "upcoming_shortfall" },
		});
		expect(autoAssign.preview("b", month, "underfunded").items).toMatchObject([
			{ categoryId: "c", before: 200, after: 500 },
		]);

		db.insert(schema.transaction)
			.values({
				id: "purchase",
				accountId: "bank",
				categoryId: "c",
				date: "2026-03-02",
				amount: -325,
			})
			.run();
		expect(category()).toMatchObject({
			available: -125,
			cashOverspent: 125,
			plan: { needed: 500, status: "overspent" },
		});
	});

	it("leaves Target Snooze in the original Budget after a same-mode Fresh Start", () => {
		const month = "2026-03";
		db.insert(schema.budgetMember)
			.values({ id: "member", budgetId: "b", userId: "u", role: "owner" })
			.run();
		service.upsert("b", "c", {
			cadence: "monthly",
			rolloverBehavior: "set_aside",
			amount: 1000,
		});
		service.setSnoozed("b", "c", month, true, "owner");
		const fresh = new BudgetService(db).freshStart("u", "b", {
			name: "Fresh",
			month,
		});
		const grid = new BudgetGridService(db);
		expect(
			grid.getGridData(fresh.id, month).groups[0].categories[0].plan,
		).toMatchObject({
			target: { amount: 1000 },
			targetSnoozed: false,
			needed: 1000,
		});
		expect(
			grid.getGridData("b", month).groups[0].categories[0].plan,
		).toMatchObject({
			targetSnoozed: true,
			needed: 0,
		});
	});

	it("does not snooze a replacement Target after deleting the original", () => {
		const month = "2026-03";
		const input = {
			cadence: "monthly",
			rolloverBehavior: "set_aside",
			amount: 1000,
		};
		service.upsert("b", "c", input);
		service.setSnoozed("b", "c", month, true, "editor");
		service.delete("b", "c");
		service.upsert("b", "c", input);
		const grid = new BudgetGridService(db);
		expect(
			grid.getGridData("b", month).groups[0].categories[0].plan,
		).toMatchObject({
			targetSnoozed: false,
			needed: 1000,
		});
	});

	it("upserts and deletes within the budget", () => {
		const first = service.upsert("b", "c", { type: "balance", amount: 100 });
		expect(service.upsert("b", "c", { type: "balance", amount: 200 })).toEqual({
			...first,
			amount: 200,
		});
		expect(service.list("other")).toEqual([]);
		expect(() =>
			service.upsert("other", "c", { type: "balance", amount: 300 }),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() => service.delete("other", "c")).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(service.list("b")).toEqual([{ ...first, amount: 200 }]);
		service.delete("b", "c");
		expect(service.list("b")).toEqual([]);
	});
	it.each([
		{ type: "unknown" },
		{ amount: -1 },
		{ amount: Number.MAX_SAFE_INTEGER + 1 },
		{ targetDate: "2025-02-29" },
		{ monthlyContribution: 0.5 },
	])("rejects invalid input %o", (patch) => {
		const input = {
			type: "balance",
			amount: 100,
			...patch,
		} as UpsertTargetInput;
		expect(() => service.upsert("b", "c", input)).toThrow(
			expect.objectContaining({ status: 400 }),
		);
		expect(service.list("b")).toEqual([]);
	});
	it("clears targetDate and monthlyContribution to null", () => {
		const first = service.upsert("b", "c", {
			type: "debt_payoff",
			amount: 500,
			targetDate: "2028-02-29",
			monthlyContribution: 100,
		});
		expect(first).toMatchObject({
			targetDate: "2028-02-29",
			monthlyContribution: 100,
		});
		const cleared = { ...first, targetDate: null, monthlyContribution: null };
		expect(service.upsert("b", "c", cleared)).toEqual(cleared);
		expect(service.list("b")).toEqual([cleared]);
	});
	it.each([
		["set_aside", 800],
		["refill_up_to", 500],
		["have_balance", 750],
	] as const)(
		"shares the %s Monthly requirement between grid and Underfunded Auto-Assign",
		(rolloverBehavior, shortfall) => {
			db.insert(schema.budgetMember)
				.values({ id: "member", budgetId: "b", userId: "u", role: "owner" })
				.run();
			db.insert(schema.financialAccount)
				.values({
					id: "bank",
					budgetId: "b",
					name: "Checking",
					type: "checking",
				})
				.run();
			db.insert(schema.transaction)
				.values([
					{
						id: "dec-spend",
						accountId: "bank",
						categoryId: "c",
						date: "2025-12-01",
						amount: -500,
					},
					{
						id: "jan-spend",
						accountId: "bank",
						categoryId: "c",
						date: "2026-01-01",
						amount: -400,
					},
					{
						id: "feb-spend",
						accountId: "bank",
						categoryId: "c",
						date: "2026-02-01",
						amount: -250,
					},
				])
				.run();
			const grid = new BudgetGridService(db);
			grid.assignMoney("b", "c", "2026-01", 700, "u");
			grid.assignMoney("b", "c", "2026-02", 200, "u");
			service.upsert(
				"b",
				"c",
				{ cadence: "monthly", rolloverBehavior, amount: 1000, dayOfMonth: 31 },
				"owner",
			);

			expect(
				grid.getGridData("b", "2026-02").groups[0].categories[0],
			).toMatchObject({
				available: 250,
				plan: {
					needed: shortfall,
					targetProgress: { baseline: 1000, shortfall, dueDate: "2026-02-28" },
				},
			});
			expect(
				new AutoAssignService(db).preview("b", "2026-02", "underfunded", ["c"]),
			).toMatchObject({ totalChange: shortfall });
		},
	);

	it("denies Viewer writes and keeps the saved Target intact after invalid edits", () => {
		const input = {
			cadence: "monthly",
			rolloverBehavior: "set_aside",
			amount: 1000,
			dayOfMonth: 12,
		} as const;
		expect(() => service.upsert("b", "c", input, "viewer")).toThrow(
			expect.objectContaining({ status: 403 }),
		);
		expect(service.list("b")).toEqual([]);
		const original = service.upsert("b", "c", input, "editor");
		expect(() =>
			service.upsert(
				"b",
				"c",
				{ ...input, dayOfMonth: 32, amount: 2000 },
				"editor",
			),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(() => service.delete("b", "c", "viewer")).toThrow(
			expect.objectContaining({ status: 403 }),
		);
		expect(service.list("b")).toEqual([original]);
		expect(
			service.upsert("b", "c", { ...input, dayOfMonth: null }, "owner"),
		).toMatchObject({ id: original.id, dayOfMonth: null });
	});

	it("rejects upsert and delete with 422 on Forecast Mode budgets", () => {
		db.insert(schema.budget)
			.values({ id: "f", name: "Forecast", mode: "forecast", createdBy: "u" })
			.run();
		db.insert(schema.categoryGroup)
			.values({ id: "fg", budgetId: "f", name: "Bills", kind: "expense" })
			.run();
		db.insert(schema.category)
			.values({ id: "fc", groupId: "fg", name: "Rent" })
			.run();
		expect(() =>
			service.upsert("f", "fc", { type: "monthly_funding", amount: 150000 }),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(() => service.delete("f", "fc")).toThrow(
			expect.objectContaining({ status: 422 }),
		);
		expect(service.list("f")).toEqual([]);
	});
});

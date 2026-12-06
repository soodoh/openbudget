import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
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
	it("requires an explicit write role for Target creation, deletion, and Snooze", () => {
		const input = {
			cadence: "monthly",
			rolloverBehavior: "set_aside",
			amount: 1000,
		} as const;
		expect(() => service.upsert("b", "c", input, undefined as never)).toThrow(
			expect.objectContaining({ status: 403 }),
		);
		const original = service.upsert("b", "c", input, "editor");
		expect(() => service.delete("b", "c", undefined as never)).toThrow(
			expect.objectContaining({ status: 403 }),
		);
		expect(() =>
			service.setSnoozed("b", "c", "2026-03", true, undefined as never),
		).toThrow(expect.objectContaining({ status: 403 }));
		expect(service.list("b")).toEqual([original]);
		expect(
			new BudgetGridService(db).getGridData("b", "2026-03").groups[0]
				.categories[0].plan.targetSnoozed,
		).toBe(false);
	});

	it("snoozes only the viewed month without changing the Target or its baseline", () => {
		const original = service.upsert(
			"b",
			"c",
			{
				cadence: "monthly",
				rolloverBehavior: "set_aside",
				amount: 1000,
			},
			"editor",
		);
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
			autoAssign.preview("b", {
				month: "2026-03",
				strategy: "underfunded",
				categoryIds: ["c"],
			}).items,
		).toEqual([]);
		expect(
			autoAssign.preview("b", {
				month: "2026-04",
				strategy: "underfunded",
				categoryIds: ["c"],
			}).totalChange,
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
		service.upsert(
			"b",
			"c",
			{
				cadence: "monthly",
				rolloverBehavior: "set_aside",
				amount: 1500,
			},
			"editor",
		);
		const grid = new BudgetGridService(db);
		const autoAssign = new AutoAssignService(db);
		const category = () => grid.getGridData("b", month).groups[0].categories[0];

		expect(
			autoAssign.preview("b", { month, strategy: "underfunded" }).totalChange,
		).toBe(1300);
		service.setSnoozed("b", "c", month, true, "editor");
		expect(category()).toMatchObject({
			available: 200,
			plan: { needed: 300, status: "upcoming_shortfall" },
		});
		expect(
			autoAssign.preview("b", { month, strategy: "underfunded" }).items,
		).toMatchObject([{ categoryId: "c", before: 200, after: 500 }]);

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
		expect(
			autoAssign.preview("b", { month, strategy: "underfunded" }).items,
		).toMatchObject([{ categoryId: "c", before: 200, after: 825 }]);
	});

	it("leaves Target Snooze in the original Budget after a same-mode Fresh Start", () => {
		const month = "2026-03";
		db.insert(schema.budgetMember)
			.values({ id: "member", budgetId: "b", userId: "u", role: "owner" })
			.run();
		service.upsert(
			"b",
			"c",
			{
				cadence: "monthly",
				rolloverBehavior: "set_aside",
				amount: 1000,
			},
			"editor",
		);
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
		} as const;
		service.upsert("b", "c", input, "editor");
		service.setSnoozed("b", "c", month, true, "editor");
		service.delete("b", "c", "editor");
		service.upsert("b", "c", input, "editor");
		const grid = new BudgetGridService(db);
		expect(
			grid.getGridData("b", month).groups[0].categories[0].plan,
		).toMatchObject({
			targetSnoozed: false,
			needed: 1000,
		});
	});

	it("lets an Editor set a card payoff date and an Owner change it without converting existing Targets", () => {
		db.insert(schema.financialAccount)
			.values({ id: "card", budgetId: "b", name: "Visa", type: "credit_card" })
			.run();
		db.insert(schema.category)
			.values([
				{ id: "payment", groupId: "g", name: "Visa", linkedAccountId: "card" },
				{ id: "loan", groupId: "g", name: "Loan Payment" },
			])
			.run();
		const ordinary = service.upsert(
			"b",
			"c",
			{ type: "balance", amount: 100 },
			"editor",
		);
		const loan = service.upsert(
			"b",
			"loan",
			{
				type: "debt_payoff",
				amount: 2000,
				monthlyContribution: 100,
			},
			"editor",
		);
		const input = {
			cadence: "custom",
			rolloverBehavior: "cc_payoff_by_date",
			targetDate: "2026-06-30",
		} as const;
		const payoff = service.upsert("b", "payment", input, "editor");
		expect(payoff).toMatchObject({
			...input,
			amount: 0,
			startMonth: null,
			nextResetDate: null,
			type: null,
		});
		expect(() => service.upsert("b", "payment", input, "viewer")).toThrow(
			expect.objectContaining({ status: 403 }),
		);
		for (const categoryId of ["c", "loan"]) {
			expect(() => service.upsert("b", categoryId, input, "editor")).toThrow(
				expect.objectContaining({ status: 422 }),
			);
		}
		expect(service.list("b")).toEqual(
			expect.arrayContaining([ordinary, loan, payoff]),
		);
		const changed = { ...payoff, targetDate: "2026-07-31" };
		expect(
			service.upsert(
				"b",
				"payment",
				{ ...input, targetDate: changed.targetDate },
				"owner",
			),
		).toEqual(changed);
		expect(service.list("b")).toEqual(
			expect.arrayContaining([ordinary, loan, changed]),
		);
	});

	it("upserts and deletes within the budget", () => {
		const first = service.upsert(
			"b",
			"c",
			{ type: "balance", amount: 100 },
			"editor",
		);
		expect(
			service.upsert("b", "c", { type: "balance", amount: 200 }, "editor"),
		).toEqual({
			...first,
			amount: 200,
		});
		expect(service.list("other")).toEqual([]);
		expect(() =>
			service.upsert("other", "c", { type: "balance", amount: 300 }, "editor"),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() => service.delete("other", "c", "editor")).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(service.list("b")).toEqual([{ ...first, amount: 200 }]);
		service.delete("b", "c", "editor");
		expect(service.list("b")).toEqual([]);
	});
	it("clears targetDate and monthlyContribution to null", () => {
		const first = service.upsert(
			"b",
			"c",
			{
				type: "debt_payoff",
				amount: 500,
				targetDate: "2028-02-29",
				monthlyContribution: 100,
			},
			"editor",
		);
		expect(first).toMatchObject({
			targetDate: "2028-02-29",
			monthlyContribution: 100,
		});
		const cleared = { ...first, targetDate: null, monthlyContribution: null };
		expect(
			service.upsert(
				"b",
				"c",
				{
					type: "debt_payoff",
					amount: first.amount,
					targetDate: null,
					monthlyContribution: null,
				},
				"editor",
			),
		).toEqual(cleared);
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
				new AutoAssignService(db).preview("b", {
					month: "2026-02",
					strategy: "underfunded",
					categoryIds: ["c"],
				}),
			).toMatchObject({ totalChange: shortfall });
		},
	);

	it("uses four or five actual Weekly occurrences for grid and Underfunded Auto-Assign", () => {
		const input = {
			cadence: "weekly",
			rolloverBehavior: "set_aside",
			amount: 1000,
			dayOfWeek: 1,
		} as const;
		const saved = service.upsert("b", "c", input, "editor");
		expect(service.list("b")).toEqual([expect.objectContaining(input)]);
		expect(saved.type).toBeNull();

		const grid = new BudgetGridService(db);
		const autoAssign = new AutoAssignService(db);
		for (const [month, baseline, dueDate] of [
			["2026-02", 4000, "2026-02-02"],
			["2026-03", 5000, "2026-03-02"],
		] as const) {
			expect(
				grid.getGridData("b", month).groups[0].categories[0].plan,
			).toMatchObject({
				targetProgress: { baseline, shortfall: baseline, dueDate },
				needed: baseline,
				status: "underfunded",
			});
			expect(
				autoAssign.preview("b", {
					month,
					strategy: "underfunded",
					categoryIds: ["c"],
				}).totalChange,
			).toBe(baseline);
		}
	});

	it.each([
		["set_aside", 2900, "2026-02-08"],
		["refill_up_to", 1900, "2026-02-15"],
		["have_balance", 2150, "2026-02-08"],
	] as const)(
		"applies %s to the Weekly requirement and locates the first unpaid occurrence",
		(rolloverBehavior, shortfall, dueDate) => {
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
				.values({
					id: "spend",
					accountId: "bank",
					categoryId: "c",
					date: "2026-02-03",
					amount: -250,
				})
				.run();
			const grid = new BudgetGridService(db);
			grid.assignMoney("b", "c", "2026-01", 1000, "u");
			grid.assignMoney("b", "c", "2026-02", 1100, "u");
			service.upsert(
				"b",
				"c",
				{ cadence: "weekly", rolloverBehavior, amount: 1000, dayOfWeek: 0 },
				"owner",
			);

			const februaryPlan = () =>
				grid.getGridData("b", "2026-02").groups[0].categories[0].plan;
			expect(februaryPlan()).toMatchObject({
				targetProgress: { baseline: 4000, shortfall, dueDate },
				needed: shortfall,
			});
			expect(
				new AutoAssignService(db).preview("b", {
					month: "2026-02",
					strategy: "underfunded",
					categoryIds: ["c"],
				}).totalChange,
			).toBe(shortfall);

			grid.assignMoney("b", "c", "2026-02", 4000, "u");
			expect(februaryPlan()).toMatchObject({
				targetProgress: { baseline: 4000, shortfall: 0, dueDate: null },
				status: "funded",
			});
		},
	);

	it("shares the Yearly requirement before, at, and after a leap-day due date", () => {
		db.insert(schema.budgetMember)
			.values({ id: "member", budgetId: "b", userId: "u", role: "owner" })
			.run();
		const grid = new BudgetGridService(db);
		grid.assignMoney("b", "c", "2028-01", 200, "u");
		grid.assignMoney("b", "c", "2028-02", 1000, "u");
		service.upsert(
			"b",
			"c",
			{
				cadence: "yearly",
				rolloverBehavior: "set_aside",
				amount: 1200,
				startMonth: "2028-01",
				targetDate: "2028-02-29",
			},
			"editor",
		);
		expect(new TargetService(db).list("b")[0]).toMatchObject({
			startMonth: "2028-01",
			targetDate: "2028-02-29",
			nextResetDate: "2028-03-01",
		});
		const autoAssign = new AutoAssignService(db);
		for (const [month, baseline, shortfall, dueDate, nextResetDate] of [
			["2028-01", 600, 400, "2028-02-29", "2028-03-01"],
			["2028-02", 1000, 0, "2028-02-29", "2028-03-01"],
			["2028-03", 100, 100, "2029-02-28", "2029-03-01"],
			["2032-02", 1200, 1200, "2032-02-29", "2032-03-01"],
		] as const) {
			expect(
				grid.getGridData("b", month).groups[0].categories[0].plan,
			).toMatchObject({
				target: { nextResetDate },
				targetProgress: { baseline, shortfall, dueDate },
				needed: shortfall,
			});
			expect(
				autoAssign.preview("b", {
					month,
					strategy: "underfunded",
					categoryIds: ["c"],
				}),
			).toMatchObject({
				totalChange: shortfall,
			});
		}
		expect(
			grid.getGridData("b", "2027-12").groups[0].categories[0].plan,
		).toMatchObject({
			targetProgress: null,
			needed: 0,
		});
	});

	it("snoozes a Yearly Target without clearing the viewed cycle's dates or baseline", () => {
		service.upsert(
			"b",
			"c",
			{
				cadence: "yearly",
				rolloverBehavior: "set_aside",
				amount: 1200,
				startMonth: "2028-01",
				targetDate: "2028-02-29",
			},
			"editor",
		);
		service.setSnoozed("b", "c", "2028-03", true, "owner");
		const grid = new BudgetGridService(db);
		const autoAssign = new AutoAssignService(db);
		expect(
			grid.getGridData("b", "2028-03").groups[0].categories[0].plan,
		).toMatchObject({
			target: { nextResetDate: "2029-03-01" },
			targetProgress: { baseline: 100, dueDate: "2029-02-28" },
			targetSnoozed: true,
			needed: 0,
		});
		expect(
			autoAssign.preview("b", {
				month: "2028-03",
				strategy: "underfunded",
				categoryIds: ["c"],
			}).totalChange,
		).toBe(0);
		expect(
			autoAssign.preview("b", {
				month: "2028-04",
				strategy: "underfunded",
				categoryIds: ["c"],
			}).totalChange,
		).toBe(110);
	});

	it("refills a Custom Target every three months from the Available carried into each cycle", () => {
		db.insert(schema.budgetMember)
			.values({ id: "member", budgetId: "b", userId: "u", role: "owner" })
			.run();
		db.insert(schema.financialAccount)
			.values({ id: "bank", budgetId: "b", name: "Checking", type: "checking" })
			.run();
		db.insert(schema.transaction)
			.values({
				id: "spend",
				accountId: "bank",
				categoryId: "c",
				date: "2026-02-10",
				amount: -400,
			})
			.run();
		const grid = new BudgetGridService(db);
		grid.assignMoney("b", "c", "2025-12", 300, "u");
		grid.assignMoney("b", "c", "2026-01", 250, "u");
		grid.assignMoney("b", "c", "2026-03", 350, "u");
		service.upsert(
			"b",
			"c",
			{
				cadence: "custom",
				rolloverBehavior: "refill_up_to",
				amount: 900,
				startMonth: "2026-01",
				targetDate: "2026-03-31",
				intervalCount: 3,
				intervalUnit: "months",
			},
			"editor",
		);
		const autoAssign = new AutoAssignService(db);
		for (const [month, baseline, shortfall, dueDate, nextResetDate] of [
			["2026-01", 200, 0, "2026-03-31", "2026-04-01"],
			["2026-02", 175, 175, "2026-03-31", "2026-04-01"],
			["2026-03", 350, 0, "2026-03-31", "2026-04-01"],
			["2026-04", 134, 134, "2026-06-30", "2026-07-01"],
			["2026-11", 200, 200, "2026-12-31", "2027-01-01"],
		] as const) {
			expect(
				grid.getGridData("b", month).groups[0].categories[0].plan,
			).toMatchObject({
				target: { nextResetDate },
				targetProgress: { baseline, shortfall, dueDate },
				needed: shortfall,
			});
			expect(
				autoAssign.preview("b", {
					month,
					strategy: "underfunded",
					categoryIds: ["c"],
				}).totalChange,
			).toBe(shortfall);
		}
	});

	it("uses live Available for a Have a Balance one-time Custom Target but stops after the due month", () => {
		db.insert(schema.budgetMember)
			.values({ id: "member", budgetId: "b", userId: "u", role: "owner" })
			.run();
		db.insert(schema.financialAccount)
			.values({ id: "bank", budgetId: "b", name: "Checking", type: "checking" })
			.run();
		db.insert(schema.transaction)
			.values({
				id: "spend",
				accountId: "bank",
				categoryId: "c",
				date: "2026-02-10",
				amount: -100,
			})
			.run();
		const grid = new BudgetGridService(db);
		grid.assignMoney("b", "c", "2026-01", 350, "u");
		grid.assignMoney("b", "c", "2026-02", 550, "u");
		service.upsert(
			"b",
			"c",
			{
				cadence: "custom",
				rolloverBehavior: "have_balance",
				amount: 900,
				startMonth: "2026-01",
				targetDate: "2026-02-10",
			},
			"editor",
		);
		expect(service.list("b")[0]).toMatchObject({
			intervalCount: null,
			intervalUnit: null,
			nextResetDate: null,
		});
		expect(
			grid.getGridData("b", "2026-02").groups[0].categories[0].plan,
		).toMatchObject({
			targetProgress: { baseline: 550, shortfall: 100, dueDate: "2026-02-10" },
		});
		const autoAssign = new AutoAssignService(db);
		expect(
			autoAssign.preview("b", {
				month: "2026-02",
				strategy: "underfunded",
				categoryIds: ["c"],
			}).totalChange,
		).toBe(100);
		for (const month of ["2026-03", "2027-02"]) {
			expect(
				grid.getGridData("b", month).groups[0].categories[0].plan,
			).toMatchObject({
				targetProgress: null,
				needed: 0,
			});
			expect(
				autoAssign.preview("b", {
					month,
					strategy: "underfunded",
					categoryIds: ["c"],
				}).items,
			).toEqual([]);
		}
	});

	it("preserves Yearly and every-two-years Custom Targets in a same-mode Fresh Start", () => {
		db.insert(schema.budgetMember)
			.values({ id: "member", budgetId: "b", userId: "u", role: "owner" })
			.run();
		db.insert(schema.category)
			.values({ id: "annual", groupId: "g", name: "Annual" })
			.run();
		const yearly = service.upsert(
			"b",
			"annual",
			{
				cadence: "yearly",
				rolloverBehavior: "set_aside",
				amount: 1200,
				startMonth: "2028-01",
				targetDate: "2028-02-29",
			},
			"editor",
		);
		const custom = service.upsert(
			"b",
			"c",
			{
				cadence: "custom",
				rolloverBehavior: "refill_up_to",
				amount: 2400,
				startMonth: "2028-01",
				targetDate: "2028-02-29",
				intervalCount: 2,
				intervalUnit: "years",
			},
			"editor",
		);
		const fresh = new BudgetService(db).freshStart("u", "b", {
			name: "Fresh",
			month: "2028-03",
		});
		const [clonedCustom, clonedYearly] = service
			.list(fresh.id)
			.sort((a, b) => a.cadence.localeCompare(b.cadence));
		for (const [original, clone] of [
			[yearly, clonedYearly],
			[custom, clonedCustom],
		]) {
			expect(clone).toEqual({
				...original,
				id: clone.id,
				categoryId: clone.categoryId,
			});
			expect(clone.id).not.toBe(original.id);
			expect(clone.categoryId).not.toBe(original.categoryId);
		}
		const grid = new BudgetGridService(db);
		for (const [month, dueDate, nextResetDate, baseline] of [
			["2028-03", "2030-02-28", "2030-03-01", 100],
			["2030-02", "2030-02-28", "2030-03-01", 2400],
			["2030-03", "2032-02-29", "2032-03-01", 100],
		] as const) {
			const plan = grid
				.getGridData(fresh.id, month)
				.groups.flatMap((group) => group.categories)
				.find((category) => category.id === clonedCustom.categoryId)?.plan;
			expect(plan).toMatchObject({
				target: { nextResetDate },
				targetProgress: { baseline, dueDate },
			});
		}
	});

	it("keeps a Custom Target's funding start across edits and rejects invalid changes atomically", () => {
		const input = {
			cadence: "custom",
			rolloverBehavior: "set_aside",
			amount: 2400,
			startMonth: "2028-01",
			targetDate: "2028-02-29",
			intervalCount: 2,
			intervalUnit: "years",
		} as const;
		expect(() => service.upsert("b", "c", input, "viewer")).toThrow(
			expect.objectContaining({ status: 403 }),
		);
		const original = service.upsert("b", "c", input, "editor");
		expect(() =>
			service.upsert(
				"b",
				"c",
				{
					...input,
					amount: 3000,
					targetDate: "2027-12-31",
				},
				"editor",
			),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(service.list("b")).toEqual([original]);
		expect(
			service.upsert(
				"b",
				"c",
				{ ...input, amount: 3000, startMonth: "2028-03" },
				"owner",
			),
		).toEqual({ ...original, amount: 3000 });
	});

	it("denies Viewer writes and lets an Owner clear a Monthly due date", () => {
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
			service.upsert(
				"f",
				"fc",
				{ type: "monthly_funding", amount: 150000 },
				"editor",
			),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(() =>
			service.upsert(
				"f",
				"fc",
				{
					cadence: "custom",
					rolloverBehavior: "cc_payoff_by_date",
					targetDate: "2026-06-30",
				},
				"owner",
			),
		).toThrow(
			expect.objectContaining({
				status: 422,
				message: "Targets are only available in Zero-Based Mode",
			}),
		);
		expect(() =>
			service.upsert(
				"f",
				"fc",
				{
					cadence: "weekly",
					rolloverBehavior: "set_aside",
					amount: 1000,
					dayOfWeek: 5,
				},
				"owner",
			),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(() =>
			service.upsert(
				"f",
				"fc",
				{
					cadence: "custom",
					rolloverBehavior: "refill_up_to",
					amount: 100,
					targetDate: "2028-02-29",
					startMonth: "2028-01",
				},
				"editor",
			),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(() => service.delete("f", "fc", "editor")).toThrow(
			expect.objectContaining({ status: 422 }),
		);
		expect(service.list("f")).toEqual([]);
	});
});

import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import {
	type AutoAssignGridSnapshot,
	AutoAssignService,
} from "@/lib/services/auto-assign-service";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { RecentMovesService } from "@/lib/services/recent-moves-service";
import { TargetService } from "@/lib/services/target-service";
import { createTestDb } from "../test-utils";

const month = "2026-03";

describe("AutoAssignService", () => {
	let db: ReturnType<typeof createTestDb>;
	let service: AutoAssignService;

	function assign(categoryId: string, month: string, assigned: number) {
		db.insert(schema.monthlyBudget)
			.values({ id: `${categoryId}-${month}`, categoryId, month, assigned })
			.run();
	}

	function transact(
		id: string,
		date: string,
		amount: number,
		categoryId: string | null,
		accountId = "checking",
	) {
		db.insert(schema.transaction)
			.values({ id, date, amount, categoryId, accountId })
			.run();
	}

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
				{ id: "budget", name: "Budget", createdBy: "u" },
				{ id: "other", name: "Other", createdBy: "u" },
			])
			.run();
		db.insert(schema.budgetMember)
			.values({ id: "member", budgetId: "budget", userId: "u", role: "owner" })
			.run();
		db.insert(schema.financialAccount)
			.values([
				{
					id: "checking",
					budgetId: "budget",
					name: "Checking",
					type: "checking",
				},
				{
					id: "tracking",
					budgetId: "budget",
					name: "Tracking",
					type: "other_asset",
					onBudget: false,
				},
				{
					id: "other-account",
					budgetId: "other",
					name: "Other Checking",
					type: "checking",
				},
			])
			.run();
		db.insert(schema.categoryGroup)
			.values([
				{ id: "group", budgetId: "budget", name: "Group" },
				{
					id: "hidden-group",
					budgetId: "budget",
					name: "Hidden group",
					isHidden: true,
				},
				{ id: "other-group", budgetId: "other", name: "Other group" },
			])
			.run();
		db.insert(schema.category)
			.values([
				{ id: "b", groupId: "group", name: "Second", sortOrder: 2 },
				{ id: "a", groupId: "group", name: "First", sortOrder: 1 },
				{ id: "hidden", groupId: "group", name: "Hidden", isHidden: true },
				{
					id: "hidden-by-group",
					groupId: "hidden-group",
					name: "Hidden by group",
				},
				{ id: "foreign", groupId: "other-group", name: "Foreign" },
			])
			.run();
		service = new AutoAssignService(db);
	});

	it("funds an upcoming Scheduled Transaction before an end-of-month Target and skips hidden Categories budget-wide", () => {
		db.insert(schema.target)
			.values([
				{
					id: "a-target",
					categoryId: "a",
					cadence: "monthly",
					rolloverBehavior: "set_aside",
					amount: 100,
				},
				{
					id: "hidden-target",
					categoryId: "hidden",
					cadence: "monthly",
					rolloverBehavior: "have_balance",
					amount: 900,
				},
				{
					id: "hidden-group-target",
					categoryId: "hidden-by-group",
					cadence: "monthly",
					rolloverBehavior: "have_balance",
					amount: 900,
				},
			])
			.run();
		db.insert(schema.scheduledTransaction)
			.values([
				{
					id: "upcoming",
					categoryId: "b",
					accountId: "checking",
					amount: -40,
					frequency: "weekly",
					nextDate: "2026-03-03",
					endDate: "2026-03-10",
					status: "active",
				},
				{
					id: "paused-upcoming",
					categoryId: "b",
					accountId: "checking",
					amount: -500,
					frequency: "monthly",
					nextDate: "2026-03-05",
					status: "paused",
				},
				{
					id: "ended-upcoming",
					categoryId: "b",
					accountId: "checking",
					amount: -600,
					frequency: "monthly",
					nextDate: "2026-03-05",
					status: "ended",
				},
			])
			.run();
		transact("income", "2026-03-01", 150, null);
		transact("foreign-income", "2026-03-01", 3000, null, "other-account");
		assign("a", month, 20);

		expect(
			service.preview("budget", { month, strategy: "underfunded" }),
		).toEqual({
			month,
			strategy: "underfunded",
			totalChange: 130,
			readyToAssignChange: -130,
			items: [
				{ categoryId: "b", categoryName: "Second", before: 0, after: 80 },
				{ categoryId: "a", categoryName: "First", before: 20, after: 70 },
			],
		});
		expect(
			service.preview("budget", {
				month,
				strategy: "underfunded",
				categoryIds: ["b", "hidden"],
			}).items,
		).toEqual([
			{ categoryId: "b", categoryName: "Second", before: 0, after: 80 },
			{ categoryId: "hidden", categoryName: "Hidden", before: 0, after: 900 },
		]);
	});

	it("funds Dining alone when Money Available excludes the earlier Fuel Target", () => {
		db.insert(schema.category)
			.values([
				{ id: "dining", groupId: "group", name: "Dining" },
				{ id: "fuel", groupId: "group", name: "Fuel" },
			])
			.run();
		db.insert(schema.target)
			.values([
				{
					id: "dining-target",
					categoryId: "dining",
					cadence: "monthly",
					rolloverBehavior: "refill_up_to",
					amount: 4000,
				},
				{
					id: "fuel-target",
					categoryId: "fuel",
					cadence: "monthly",
					rolloverBehavior: "set_aside",
					dayOfMonth: 5,
					amount: 10000,
				},
			])
			.run();
		transact("income", "2026-02-01", 11000, null);
		assign("dining", "2026-02", 1000);

		expect(
			service.preview("budget", { month, strategy: "underfunded" }).items,
		).toEqual([
			{ categoryId: "fuel", categoryName: "Fuel", before: 0, after: 10000 },
		]);
		const preview = service.preview("budget", {
			month,
			strategy: "underfunded",
			categoryIds: ["dining"],
			limitToReadyToAssign: true,
		});
		expect(preview.items).toEqual([
			{ categoryId: "dining", categoryName: "Dining", before: 0, after: 3000 },
		]);
		expect(preview.readyToAssignChange).toBe(-3000);
		service.apply("budget", month, preview.items, "u");

		const grid = new BudgetGridService(db).getGridData("budget", month);
		const rows = grid.groups.flatMap((group) => group.categories);
		expect(rows.find(({ id }) => id === "dining")).toMatchObject({
			assigned: 3000,
			available: 4000,
			rollover: 1000,
		});
		expect(rows.find(({ id }) => id === "fuel")).toMatchObject({
			assigned: 0,
			available: 0,
		});
		expect(grid.readyToAssign).toBe(7000);

		// An in-scope row does not become a manual selection. Only checks lift the cash limit.
		expect(
			service.preview("budget", {
				month,
				strategy: "underfunded",
				categoryIds: ["fuel"],
				limitToReadyToAssign: true,
			}).totalChange,
		).toBe(7000);
		expect(
			service.preview("budget", {
				month,
				strategy: "underfunded",
				categoryIds: ["fuel"],
			}).totalChange,
		).toBe(10000);
		expect(
			service.preview("budget", {
				month,
				strategy: "underfunded",
				categoryIds: [],
				limitToReadyToAssign: true,
			}).items,
		).toEqual([]);
	});

	it("lets early bill funding also count toward a later Monthly Target without promoting the Target", () => {
		new TargetService(db).upsert(
			"budget",
			"a",
			{
				cadence: "monthly",
				dayOfMonth: 20,
				amount: 10000,
				rolloverBehavior: "set_aside",
			},
			"editor",
		);
		db.insert(schema.scheduledTransaction)
			.values(
				[
					{
						id: "early",
						categoryId: "a",
						amount: -1000,
						nextDate: "2026-03-02",
					},
					{
						id: "middle",
						categoryId: "b",
						amount: -9000,
						nextDate: "2026-03-03",
					},
				].map((bill) => ({
					...bill,
					accountId: "checking",
					frequency: "once" as const,
				})),
			)
			.run();
		transact("income", "2026-03-01", 10000, null);
		expect(
			service.preview("budget", { month, strategy: "underfunded" }).items,
		).toMatchObject([
			{ categoryId: "a", before: 0, after: 1000 },
			{ categoryId: "b", before: 0, after: 9000 },
		]);
		transact("more-income", "2026-03-01", 10000, null);
		expect(
			service.preview("budget", { month, strategy: "underfunded" }).items,
		).toMatchObject([
			{ categoryId: "a", before: 0, after: 10000 },
			{ categoryId: "b", before: 0, after: 9000 },
		]);
	});

	it("does not fund the same credit overspending through both spending and payment Categories, but still funds a payoff Target", () => {
		for (const id of ["card", "quiet"]) {
			db.insert(schema.financialAccount)
				.values({ id, budgetId: "budget", name: id, type: "credit_card" })
				.run();
			db.insert(schema.category)
				.values({
					id: `${id}-payment`,
					groupId: "group",
					name: id,
					linkedAccountId: id,
				})
				.run();
			transact(`${id}-debt`, "2026-02-01", -900, null, id);
		}
		transact("income", "2026-03-01", 1000, null);
		transact("credit-spending", "2026-03-05", -300, "a", "card");
		const grid = new BudgetGridService(db);
		const categories = () =>
			grid
				.getGridData("budget", month)
				.groups.flatMap(({ categories }) => categories);
		expect(
			categories().find(({ id }) => id === "card-payment")?.plan,
		).toMatchObject({ needed: 300, status: "underfunded" });
		expect(
			categories().find(({ id }) => id === "quiet-payment")?.plan,
		).toMatchObject({ needed: 0, status: "none" });
		expect(
			service.preview("budget", { month, strategy: "underfunded" }).items,
		).toMatchObject([{ categoryId: "a", before: 0, after: 300 }]);

		new TargetService(db).upsert(
			"budget",
			"card-payment",
			{
				cadence: "custom",
				rolloverBehavior: "cc_payoff_by_date",
				targetDate: "2026-05-31",
			},
			"owner",
		);
		const preview = service.preview("budget", {
			month,
			strategy: "underfunded",
		});
		expect(preview.items).toMatchObject([
			{ categoryId: "a", before: 0, after: 300 },
			{ categoryId: "card-payment", before: 0, after: 300 },
		]);
		const recentMoves = new RecentMovesService(db);
		expect(recentMoves.list("budget", "u")).toEqual([]);
		expect(grid.getGridData("budget", month).readyToAssign).toBe(1000);
		service.apply("budget", month, preview.items, "u");
		expect(categories().find(({ id }) => id === "a")).toMatchObject({
			assigned: 300,
			available: 0,
		});
		expect(categories().find(({ id }) => id === "card-payment")).toMatchObject({
			assigned: 300,
			available: 600,
			plan: { needed: 0 },
		});
		expect(grid.getGridData("budget", month).readyToAssign).toBe(400);
		expect(recentMoves.list("budget", "u")).toMatchObject([
			{
				kind: "auto_assign",
				actorUserId: "u",
				moves: [
					{ targetCategoryId: "card-payment", amount: 300 },
					{ targetCategoryId: "a", amount: 300 },
				],
			},
		]);
	});

	it("interleaves Weekly Target occurrences and bills, breaking due date ties by grid order", () => {
		db.insert(schema.categoryGroup)
			.values({
				id: "earlier-group",
				budgetId: "budget",
				name: "Earlier Group",
				sortOrder: -1,
			})
			.run();
		db.insert(schema.category)
			.values([
				{
					id: "earlier-row",
					groupId: "earlier-group",
					name: "Earlier row",
					sortOrder: 3,
				},
				{
					id: "later-row",
					groupId: "earlier-group",
					name: "Later row",
					sortOrder: 4,
				},
				{ id: "weekly", groupId: "group", name: "Weekly", sortOrder: 0 },
				{
					id: "dated-this-month",
					groupId: "group",
					name: "Dated",
					sortOrder: 3,
				},
			])
			.run();
		const targets = new TargetService(db);
		for (const id of ["a", "earlier-row", "later-row"])
			targets.upsert(
				"budget",
				id,
				{
					cadence: "monthly",
					dayOfMonth: 8,
					amount: 100,
					rolloverBehavior: "set_aside",
				},
				"owner",
			);
		targets.upsert(
			"budget",
			"weekly",
			{
				cadence: "weekly",
				dayOfWeek: 1,
				amount: 20,
				rolloverBehavior: "set_aside",
			},
			"owner",
		);
		targets.upsert(
			"budget",
			"dated-this-month",
			{
				cadence: "custom",
				targetDate: "2026-03-05",
				startMonth: month,
				amount: 100,
				rolloverBehavior: "set_aside",
			},
			"owner",
		);
		assign("weekly", month, 20);
		assign("b", month, 40);
		db.insert(schema.scheduledTransaction)
			.values([
				{
					id: "uncovered",
					categoryId: "b",
					accountId: "checking",
					amount: -100,
					frequency: "once",
					nextDate: "2026-03-10",
				},
				{
					id: "covered",
					categoryId: "b",
					accountId: "checking",
					amount: -40,
					frequency: "once",
					nextDate: "2026-03-03",
				},
			])
			.run();
		transact("income", "2026-03-01", 580, null);

		expect(
			service.preview("budget", { month, strategy: "underfunded" }),
		).toMatchObject({
			totalChange: 520,
			items: [
				{ categoryId: "dated-this-month", after: 100 },
				{ categoryId: "earlier-row", after: 100 },
				{ categoryId: "later-row", after: 100 },
				{ categoryId: "a", after: 100 },
				{ categoryId: "weekly", before: 20, after: 40 },
				{ categoryId: "b", before: 40, after: 140 },
			],
		});
	});

	it("funds actual Payment Available deficits first, then month-end Targets, future Targets by date, and remaining card needs last", () => {
		db.insert(schema.financialAccount)
			.values({
				id: "card",
				budgetId: "budget",
				name: "Card",
				type: "credit_card",
			})
			.run();
		db.insert(schema.category)
			.values([
				{
					id: "early-date",
					groupId: "group",
					name: "Early Date",
					sortOrder: 3,
				},
				{
					id: "payment",
					groupId: "group",
					name: "Payment",
					linkedAccountId: "card",
					sortOrder: 4,
				},
			])
			.run();
		const targets = new TargetService(db);
		targets.upsert(
			"budget",
			"a",
			{
				cadence: "yearly",
				targetDate: "2026-03-31",
				startMonth: month,
				amount: 100,
				rolloverBehavior: "set_aside",
			},
			"owner",
		);
		targets.upsert(
			"budget",
			"b",
			{
				cadence: "custom",
				targetDate: "2026-05-15",
				startMonth: month,
				amount: 300,
				rolloverBehavior: "set_aside",
			},
			"owner",
		);
		targets.upsert(
			"budget",
			"early-date",
			{
				cadence: "custom",
				targetDate: "2026-04-15",
				startMonth: month,
				amount: 200,
				rolloverBehavior: "set_aside",
			},
			"owner",
		);
		targets.upsert(
			"budget",
			"payment",
			{
				cadence: "custom",
				targetDate: "2026-03-20",
				rolloverBehavior: "cc_payoff_by_date",
			},
			"owner",
		);
		transact("debt", "2026-02-01", -900, null, "card");
		transact("income", "2026-03-01", 100, null);
		assign("payment", month, -50);
		expect(
			service.preview("budget", { month, strategy: "underfunded" }).items,
		).toMatchObject([
			{ categoryId: "payment", before: -50, after: 0 },
			{ categoryId: "a", after: 100 },
		]);

		transact("more-income", "2026-03-02", 225, null);
		expect(
			service.preview("budget", { month, strategy: "underfunded" }),
		).toMatchObject({
			totalChange: 375,
			items: [
				{ categoryId: "payment", before: -50, after: 25 },
				{ categoryId: "a", after: 100 },
				{ categoryId: "early-date", after: 100 },
				{ categoryId: "b", after: 100 },
			],
		});
	});

	it("accepts an injected grid snapshot and does not budget-wide fund against negative readyToAssign", () => {
		const snapshot: AutoAssignGridSnapshot = {
			readyToAssign: -50,
			groups: [
				{
					isHidden: false,
					sortOrder: 0,
					categories: [
						{
							id: "a",
							name: "Injected",
							sortOrder: 0,
							isHidden: false,
							assigned: 10,
							available: 20,
							plan: { needed: 99 },
						},
					],
				},
			],
		};
		service = new AutoAssignService(db, (id, requestedMonth) => {
			expect([id, requestedMonth]).toEqual(["budget", month]);
			return snapshot;
		});
		expect(
			service.preview("budget", { month, strategy: "underfunded" }),
		).toMatchObject({
			items: [],
			totalChange: 0,
		});
		expect(
			service.preview("budget", {
				month,
				strategy: "underfunded",
				categoryIds: ["a"],
			}).items,
		).toEqual([
			{ categoryId: "a", categoryName: "Injected", before: 10, after: 109 },
		]);
		expect(
			service.preview("budget", {
				month,
				strategy: "underfunded",
				categoryIds: [],
			}).items,
		).toEqual([]);
		expect(() =>
			service.preview("budget", {
				month,
				strategy: "underfunded",
				categoryIds: ["foreign"],
			}),
		).toThrow(expect.objectContaining({ status: 404 }));
	});

	it("sets assignments from the exact prior month and uses net direct and split on-budget spending", () => {
		assign("a", "2026-01", 400);
		assign("a", "2026-02", 120);
		assign("a", month, 20);
		transact("purchase", "2026-02-03", -80, "a");
		transact("refund", "2026-02-10", 10, "a");
		transact("split-parent", "2026-02-28", -50, null);
		db.insert(schema.transactionSplit)
			.values([
				{
					id: "split-a",
					transactionId: "split-parent",
					categoryId: "a",
					amount: -30,
				},
				{
					id: "split-b",
					transactionId: "split-parent",
					categoryId: "b",
					amount: -20,
				},
			])
			.run();
		transact("b-income", "2026-02-20", 30, "b");
		transact("tracking-outflow", "2026-02-15", -900, "a", "tracking");
		transact("other-outflow", "2026-02-15", -900, "a", "other-account");
		transact("current-month", "2026-03-01", -20, "a");

		expect(
			service.preview("budget", { month, strategy: "assigned_last_month" }),
		).toMatchObject({
			totalChange: 100,
			items: [{ categoryId: "a", before: 20, after: 120 }],
		});
		expect(
			service.preview("budget", { month, strategy: "spent_last_month" }),
		).toMatchObject({
			totalChange: 80,
			items: [{ categoryId: "a", before: 20, after: 100 }],
		});
	});

	it("rounds averages across the latest twelve prior active budget months, including zeros for the selected category", () => {
		assign("a", "2024-01", 9000);
		transact("too-old", "2024-01-02", -9000, "a");
		assign("a", "2024-02", 37);
		transact("outflow", "2024-02-02", -300, "a");
		transact("split-parent", "2024-02-03", -20, null);
		db.insert(schema.transactionSplit)
			.values({
				id: "split-outflow",
				transactionId: "split-parent",
				categoryId: "a",
				amount: -20,
			})
			.run();
		transact("refund", "2024-02-04", 100, "a");
		for (let monthOfYear = 3; monthOfYear <= 12; monthOfYear++)
			assign("b", `2024-${String(monthOfYear).padStart(2, "0")}`, 100);
		assign("foreign", "2025-11", 9000);
		transact("off-budget", "2025-12-01", -9000, "a", "tracking");
		transact("budget-income", "2026-02-01", 100, null);
		assign("a", month, 50);
		assign("a", "2026-04", 9000);

		expect(
			service.preview("budget", {
				month,
				strategy: "average_assigned",
				categoryIds: ["a"],
			}),
		).toMatchObject({
			totalChange: -47,
			items: [{ categoryId: "a", before: 50, after: 3 }],
		});
		expect(
			service.preview("budget", {
				month,
				strategy: "average_spent",
				categoryIds: ["a"],
			}),
		).toMatchObject({
			totalChange: -23,
			items: [{ categoryId: "a", before: 50, after: 27 }],
		});
	});

	it.each([
		"assigned_last_month",
		"spent_last_month",
		"average_assigned",
		"average_spent",
	] as const)("uses zero with no prior history for %s", (strategy) => {
		assign("a", "0001-01", 30);
		expect(
			service.preview("budget", { month: "0001-01", strategy }).items,
		).toMatchObject([{ categoryId: "a", before: 30, after: 0 }]);
	});

	it("returns only excess current-month Assigned to Ready to Assign and records the previewed moves", () => {
		db.insert(schema.target)
			.values([
				{
					id: "set-aside",
					categoryId: "a",
					amount: 100,
					cadence: "monthly",
					rolloverBehavior: "set_aside",
				},
				{
					id: "refill",
					categoryId: "b",
					amount: 100,
					cadence: "monthly",
					rolloverBehavior: "refill_up_to",
				},
				{
					id: "overspent",
					categoryId: "hidden-by-group",
					amount: 100,
					cadence: "monthly",
					rolloverBehavior: "set_aside",
				},
			])
			.run();
		transact("income", "2026-02-01", 1000, null);
		assign("a", month, 200);
		transact("a-spending", "2026-03-01", -180, "a");
		assign("b", "2026-02", 70);
		assign("b", month, 80);
		transact("b-spending", "2026-03-01", -20, "b");
		assign("hidden", month, 60); // Untargeted, even when explicitly in scope.
		assign("hidden-by-group", month, 130);
		transact("overspending", "2026-03-01", -150, "hidden-by-group");
		const categoryIds = ["a", "b", "hidden", "hidden-by-group"];
		const grid = new BudgetGridService(db);
		const before = grid.getGridData("budget", month);
		const preview = service.preview("budget", {
			month,
			strategy: "reduce_overfunding",
			categoryIds,
		});
		expect(preview).toEqual({
			month,
			strategy: "reduce_overfunding",
			totalChange: -70,
			readyToAssignChange: 70,
			items: [
				{ categoryId: "a", categoryName: "First", before: 200, after: 180 },
				{ categoryId: "b", categoryName: "Second", before: 80, after: 30 },
			],
		});
		expect(grid.getGridData("budget", month)).toEqual(before);
		service.apply("budget", month, preview.items, "u", "reduce_overfunding");
		const after = grid.getGridData("budget", month);
		expect(after.readyToAssign - before.readyToAssign).toBe(70);
		expect(
			after.groups
				.flatMap(({ categories }) => categories)
				.map(({ id, assigned, available }) => [id, assigned, available]),
		).toEqual(
			expect.arrayContaining([
				["a", 180, 0],
				["b", 30, 80],
				["hidden", 60, 60],
				["hidden-by-group", 130, -20],
			]),
		);
		expect(
			service.preview("budget", {
				month,
				strategy: "reduce_overfunding",
				categoryIds,
			}),
		).toMatchObject({ items: [], totalChange: 0 });
		expect(new RecentMovesService(db).list("budget", "u")).toMatchObject([
			{
				kind: "auto_assign",
				actorUserId: "u",
				moves: expect.arrayContaining([
					{
						id: expect.any(String),
						sourceCategoryId: "a",
						sourceCategoryName: "First",
						targetCategoryId: null,
						targetCategoryName: null,
						amount: 20,
					},
					{
						id: expect.any(String),
						sourceCategoryId: "b",
						sourceCategoryName: "Second",
						targetCategoryId: null,
						targetCategoryName: null,
						amount: 50,
					},
				]),
			},
		]);
	});

	it("does not sweep Rollover even when a Target is already funded by it", () => {
		db.insert(schema.target)
			.values([
				{
					id: "a-balance",
					categoryId: "a",
					amount: 100,
					cadence: "monthly",
					rolloverBehavior: "have_balance",
				},
				{
					id: "b-balance",
					categoryId: "b",
					amount: 100,
					cadence: "monthly",
					rolloverBehavior: "have_balance",
				},
			])
			.run();
		assign("a", "2026-02", 175);
		assign("b", "2026-02", 175);
		assign("a", month, 25);
		assign("b", month, -25);

		expect(
			service.preview("budget", { month, strategy: "reduce_overfunding" }),
		).toMatchObject({
			items: [{ categoryId: "a", before: 25, after: 0 }],
			totalChange: -25,
		});
		expect(
			service.preview("budget", {
				month,
				strategy: "reduce_overfunding",
				categoryIds: ["b"],
			}),
		).toMatchObject({ items: [], totalChange: 0 });
	});

	it("resets assigned or available and omits unchanged items", () => {
		assign("a", "2026-02", 100);
		assign("a", month, 25);
		transact("expense", "2026-03-02", -10, "a");
		transact("overspent", "2026-03-02", -50, "b");
		expect(
			service.preview("budget", { month, strategy: "reset_assigned" }),
		).toMatchObject({
			totalChange: -25,
			items: [{ categoryId: "a", before: 25, after: 0 }],
		});
		expect(
			service.preview("budget", { month, strategy: "reset_available" }),
		).toMatchObject({
			totalChange: -65,
			items: [
				{ categoryId: "a", before: 25, after: -90 },
				{ categoryId: "b", before: 0, after: 50 },
			],
		});
	});

	it("upserts a batch and rolls back the entire batch if one before amount is stale", () => {
		assign("a", month, 20);
		expect(() =>
			service.apply(
				"budget",
				month,
				[
					{ categoryId: "b", before: 0, after: 50 },
					{ categoryId: "a", before: 19, after: 25 },
				],
				"u",
			),
		).toThrow(expect.objectContaining({ status: 409 }));
		expect(db.select().from(schema.monthlyBudget).all()).toMatchObject([
			{ categoryId: "a", assigned: 20 },
		]);

		service.apply(
			"budget",
			month,
			[
				{ categoryId: "a", before: 20, after: 25 },
				{ categoryId: "b", before: 0, after: -5 },
			],
			"u",
		);
		expect(db.select().from(schema.monthlyBudget).all()).toMatchObject([
			{ id: `a-${month}`, categoryId: "a", month, assigned: 25 },
			{ categoryId: "b", month, assigned: -5 },
		]);
	});

	it("rejects invalid months, strategies, duplicate changes and categories outside the budget", () => {
		const change = { categoryId: "a", before: 0, after: 50 };
		expect(() =>
			service.preview("budget", { month: "2026-13", strategy: "underfunded" }),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(() =>
			service.preview("budget", { month, strategy: "unknown" }),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(() =>
			service.preview("budget", {
				month,
				strategy: "reset_available",
				categoryIds: ["missing"],
			}),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() => service.apply("budget", month, [change, change], "u")).toThrow(
			expect.objectContaining({ status: 400 }),
		);
		expect(() =>
			service.apply(
				"budget",
				month,
				[change, { ...change, categoryId: "foreign" }],
				"u",
			),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(db.select().from(schema.monthlyBudget).all()).toEqual([]);
	});

	it("rejects preview and apply with 422 on Forecast Mode budgets", () => {
		db.insert(schema.budget)
			.values({
				id: "forecast",
				name: "Forecast",
				mode: "forecast",
				createdBy: "u",
			})
			.run();
		db.insert(schema.budgetMember)
			.values({
				id: "forecast-member",
				budgetId: "forecast",
				userId: "u",
				role: "owner",
			})
			.run();
		db.insert(schema.categoryGroup)
			.values({
				id: "forecast-group",
				budgetId: "forecast",
				name: "Bills",
				kind: "expense",
			})
			.run();
		db.insert(schema.category)
			.values({
				id: "forecast-cat",
				groupId: "forecast-group",
				name: "Rent",
			})
			.run();

		expect(() =>
			service.preview("forecast", { month, strategy: "underfunded" }),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(() =>
			service.apply(
				"forecast",
				month,
				[{ categoryId: "forecast-cat", before: 0, after: 1000 }],
				"u",
			),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(db.select().from(schema.monthlyBudget).all()).toEqual([]);
	});
});

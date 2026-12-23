import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type {
	CashFlowGrouping,
	CashFlowNode,
	CashFlowReport,
} from "@/lib/contracts/cash-flow";
import type { BudgetMode } from "@/lib/contracts/common";
import type { ReportComparisonKind } from "@/lib/contracts/report-comparison";
import {
	type ReportDrillDownTargetInput,
	reportDrillDownTargetInput,
} from "@/lib/contracts/report-drill-down";
import {
	type ReportFiltersInput,
	reportFiltersInput,
} from "@/lib/contracts/report-filters";
import { monthsReportPeriod } from "@/lib/contracts/report-period";
import { ReportService } from "@/lib/services/report-service";
import { createTestDb } from "../test-utils";

const MARCH = monthsReportPeriod("2026-03", "2026-03");
const now = () => new Date("2026-04-15T12:00:00Z");

describe("ReportService Cash Flow", () => {
	let db: BunSQLiteDatabase<typeof schema>;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "user", name: "Ana", email: "ana@example.com" })
			.run();
		db.insert(schema.budget)
			.values({
				id: "budget",
				name: "Budget",
				currency: "USD",
				mode: "forecast",
				createdBy: "user",
			})
			.run();
		const account = (
			id: string,
			type: "checking" | "savings" | "credit_card" | "real_estate",
		) => ({
			id,
			budgetId: "budget",
			name: id,
			type,
			onBudget: type !== "real_estate",
		});
		db.insert(schema.financialAccount)
			.values([
				account("checking", "checking"),
				account("savings", "savings"),
				account("visa", "credit_card"),
				account("house", "real_estate"),
			])
			.run();
		const group = (
			id: string,
			name: string,
			sortOrder: number,
			kind: "income" | "expense" | "cc_payment" = "expense",
		) => ({ id, budgetId: "budget", name, kind, sortOrder });
		db.insert(schema.categoryGroup)
			.values([
				group("pay", "Pay", 0, "income"),
				group("cards", "Credit Card Payments", 1, "cc_payment"),
				group("unused", "Unused", 2),
				group("food", "Food", 3),
				group("living", "Living", 4),
			])
			.run();
		db.insert(schema.category)
			.values(
				[
					["salary", "pay", "Salary"],
					["bonus", "pay", "Bonus"],
					["pay-visa", "cards", "Visa"],
					["groceries", "food", "Groceries"],
					["dining", "food", "Dining"],
					["rent", "living", "Rent"],
					["utilities", "living", "Utilities"],
					["supplies", "living", "Home Supplies"],
				].map(([id, groupId, name]) => ({ id, groupId, name })),
			)
			.run();
	});

	function setMode(mode: BudgetMode) {
		db.update(schema.budget)
			.set({ mode })
			.where(eq(schema.budget.id, "budget"))
			.run();
	}

	let entries = 0;
	function addEntry(
		amount: number,
		categoryId: string | null = null,
		entry: Partial<typeof schema.transaction.$inferInsert> = {},
	) {
		const id = entry.id ?? `entry-${++entries}`;
		db.insert(schema.transaction)
			.values({
				accountId: "checking",
				date: "2026-03-10",
				amount,
				categoryId,
				...entry,
				id,
			})
			.run();
		return id;
	}

	function addTransfer(
		from: string,
		to: string,
		amount: number,
		entry: Partial<typeof schema.transaction.$inferInsert> = {},
	) {
		const [out, into] = [`out-${++entries}`, `into-${entries}`];
		addEntry(-amount, null, {
			accountId: from,
			transferTransactionId: into,
			...entry,
			id: out,
		});
		addEntry(amount, null, {
			accountId: to,
			transferTransactionId: out,
			id: into,
		});
	}

	function addPayee(name: string, income: number) {
		const id = name.toLowerCase().replaceAll(" ", "-");
		db.insert(schema.payee).values({ id, name, budgetId: "budget" }).run();
		addEntry(income, null, { payeeId: id });
	}

	const FROM_TRIP = {
		goalId: "trip",
		goalLinkKind: "spend_from_goal",
	} as const;
	function addGoal() {
		db.insert(schema.goal)
			.values({
				id: "trip",
				budgetId: "budget",
				name: "Trip",
				kind: "save_up",
				targetAmount: 100_000,
			})
			.run();
	}

	/** `living` plans By Group as Fixed; `food` has a Category in two buckets. */
	function spreadFlexBuckets() {
		db.update(schema.categoryGroup)
			.set({ budgetingScope: "by_group", flexBucket: "fixed" })
			.where(eq(schema.categoryGroup.id, "living"))
			.run();
		db.update(schema.category)
			.set({ flexBucket: "non_monthly" })
			.where(eq(schema.category.id, "dining"))
			.run();
	}

	const reports = () => new ReportService(db, undefined, undefined, now);

	function cashFlow({
		filters = {},
		grouping,
		comparison,
	}: {
		filters?: ReportFiltersInput;
		grouping?: CashFlowGrouping;
		comparison?: ReportComparisonKind;
	} = {}) {
		return reports().getCashFlow(
			"budget",
			MARCH,
			reportFiltersInput.parse(filters),
			grouping,
			comparison,
		);
	}

	/** Each node's label, amount and share, a column at a time. */
	const columns = ({ nodes }: CashFlowReport) =>
		[...new Set(nodes.map(({ column }) => column))].map((column) =>
			nodes
				.filter((node) => node.column === column)
				.map(({ label, amount, percentOfFlow }) => [
					label,
					amount,
					Math.round(percentOfFlow * 10) / 10,
				]),
		);
	const amounts = (report: CashFlowReport) =>
		columns(report).map((bands) =>
			bands.map(([label, amount]) => [label, amount]),
		);
	const kinds = ({ nodes }: CashFlowReport) => nodes.map(({ kind }) => kind);

	/** Checks the accounting equation, and that the bands carry exactly it. */
	function expectConserved(report: CashFlowReport) {
		const { totalIncome, totalExpenses, deficit, surplus, totalFlow } = report;
		expect(totalIncome + deficit).toBe(totalFlow);
		expect(totalExpenses + surplus).toBe(totalFlow);
		expect(Math.min(deficit, surplus)).toBe(0);
		for (const band of [...report.nodes, ...report.links]) {
			expect(band.amount, band.label).toBeGreaterThan(0);
			expect(Number.isInteger(band.amount)).toBe(true);
		}
		expect(JSON.stringify(report)).not.toMatch(/NaN|Infinity/);

		const sum = (bands: { amount: number }[]) =>
			bands.reduce((total, { amount }) => total + amount, 0);
		const pool = report.nodes.find(({ kind }) => kind === "pool");
		for (const node of report.nodes) {
			const inflow = report.links.filter(
				({ targetId }) => targetId === node.id,
			);
			const outflow = report.links.filter(
				({ sourceId }) => sourceId === node.id,
			);
			if (node.column > 0) expect(sum(inflow)).toBe(node.amount);
			// A band that feeds others hands on all of it.
			if (node.column < 2 || node.kind === "bucket" || outflow.length > 0) {
				expect(sum(outflow)).toBe(node.amount);
			}
		}
		expect(sum(pool ? [pool] : [])).toBe(totalFlow);
	}

	it("flows income through the pool to Category Groups and Net Savings in a surplus", () => {
		addEntry(500_000, "salary");
		addEntry(-200_000, "rent");
		addEntry(-30_000, "utilities");
		addEntry(-5_000, "supplies");
		// Refunded more than it spent, so it is neither spending nor income.
		addEntry(9_000, "supplies");
		addEntry(-70_000, "groceries");
		addEntry(-20_000, "dining");

		const byGroup = cashFlow();
		expect(byGroup).toMatchObject({
			startDate: "2026-03-01",
			endDate: "2026-03-31",
			totalIncome: 500_000,
			totalExpenses: 320_000,
			deficit: 0,
			surplus: 180_000,
			totalFlow: 500_000,
			savingsRate: 0.36,
		});
		expect(byGroup.positiveInflowCategories).toEqual([
			{
				categoryId: "supplies",
				categoryName: "Home Supplies",
				groupName: "Living",
				amount: 4_000,
				transactionCount: 2,
				drillDown: {
					role: "net_inflow",
					filters: { include: { categoryIds: ["supplies"] } },
				},
			},
		]);
		expect(columns(byGroup)).toEqual([
			[["Salary", 500_000, 100]],
			[["Cash Pool", 500_000, 100]],
			[
				["Living", 230_000, 46],
				["Food", 90_000, 18],
				["Net Savings", 180_000, 36],
			],
		]);
		expect(kinds(byGroup)).toEqual([
			"income",
			"pool",
			"group",
			"group",
			"savings",
		]);
		expect(byGroup.nodes[0]).toMatchObject({ sublabel: "Pay", groupId: "pay" });
		expect(byGroup.links.map(({ label }) => label)).toEqual([
			"Salary → Cash Pool",
			"Cash Pool → Living",
			"Cash Pool → Food",
			"Cash Pool → Net Savings",
		]);
		expectConserved(byGroup);

		const byCategory = cashFlow({ grouping: "category" });
		expect(columns(byCategory)[2]).toEqual([
			["Rent", 200_000, 40],
			["Groceries", 70_000, 14],
			["Utilities", 30_000, 6],
			["Dining", 20_000, 4],
			["Net Savings", 180_000, 36],
		]);
		expect(byCategory.nodes[2]).toMatchObject({
			kind: "category",
			sublabel: "Living",
			groupId: "living",
		});
		expectConserved(byCategory);
	});

	/** The ticket's March: Living and Food, and Home Supplies refunded past zero. */
	function addGroupedMonth() {
		addEntry(500_000, "salary");
		addEntry(-200_000, "rent");
		addEntry(-30_000, "utilities");
		addEntry(-5_000, "supplies");
		addEntry(9_000, "supplies");
		addEntry(-70_000, "groceries");
		addEntry(-20_000, "dining");
	}

	const linkAmounts = ({ links }: Pick<CashFlowReport, "links">) =>
		links.map(({ label, amount }) => [label, amount]);

	it.each(["forecast", "zero_based"] as const)(
		"draws Group → Category as four columns, with Net Savings beside the groups (%s)",
		(mode) => {
			setMode(mode);
			addGroupedMonth();
			// Zero-Based income has a Payee in place of a Category.
			if (mode === "zero_based") {
				db.update(schema.transaction)
					.set({ categoryId: null })
					.where(eq(schema.transaction.categoryId, "salary"))
					.run();
			}

			const report = cashFlow({ grouping: "group_to_category" });
			expect(columns(report).slice(1)).toEqual([
				[["Cash Pool", 500_000, 100]],
				[
					["Living", 230_000, 46],
					["Food", 90_000, 18],
					["Net Savings", 180_000, 36],
				],
				[
					["Rent", 200_000, 40],
					["Utilities", 30_000, 6],
					["Groceries", 70_000, 14],
					["Dining", 20_000, 4],
				],
			]);
			expect(linkAmounts(report).slice(1)).toEqual([
				["Cash Pool → Living", 230_000],
				["Cash Pool → Food", 90_000],
				["Cash Pool → Net Savings", 180_000],
				["Living → Rent", 200_000],
				["Living → Utilities", 30_000],
				["Food → Groceries", 70_000],
				["Food → Dining", 20_000],
			]);
			expectConserved(report);
		},
	);

	it("keeps Uncategorized beside the groups, and balances a deficit", () => {
		addEntry(100_000, "salary");
		addEntry(-90_000, "rent");
		addEntry(-70_000, "groceries");
		addEntry(-80_000);

		const report = cashFlow({ grouping: "group_to_category" });
		expect(amounts(report)).toEqual([
			[
				["Salary", 100_000],
				["Deficit (From Cash / Savings)", 140_000],
			],
			[["Cash Pool", 240_000]],
			[
				["Living", 90_000],
				["Uncategorized", 80_000],
				["Food", 70_000],
			],
			[
				["Rent", 90_000],
				["Groceries", 70_000],
			],
		]);
		expectConserved(report);
	});

	it("breaks every expense group into its Categories, whatever the grouping", () => {
		addGroupedMonth();
		spreadFlexBuckets();

		for (const grouping of [
			"category_group",
			"category",
			"group_to_category",
			"flex_bucket",
		] as const) {
			const { groups } = cashFlow({ grouping });
			expect(
				groups.map(({ group, categories, links }) => ({
					group: [group.id, group.amount, group.column],
					categories: categories.map(
						({ label, amount, column, percentOfFlow }) => [
							label,
							amount,
							column,
							Math.round(percentOfFlow),
						],
					),
					links: linkAmounts({ links }),
				})),
				grouping,
			).toEqual([
				{
					group: ["group:living", 230_000, 2],
					categories: [
						["Rent", 200_000, 3, 40],
						["Utilities", 30_000, 3, 6],
					],
					links: [
						["Cash Pool → Living", 230_000],
						["Living → Rent", 200_000],
						["Living → Utilities", 30_000],
					],
				},
				{
					group: ["group:food", 90_000, 2],
					categories: [
						["Groceries", 70_000, 3, 14],
						["Dining", 20_000, 3, 4],
					],
					links: [
						["Cash Pool → Food", 90_000],
						["Food → Groceries", 70_000],
						["Food → Dining", 20_000],
					],
				},
			]);
		}
		expect(
			cashFlow({ filters: { include: { categoryIds: ["salary"] } } }),
		).toHaveProperty("groups", []);
	});

	it("balances a deficit from the left, with a negative savings rate", () => {
		addEntry(300_000, "salary");
		addEntry(-240_000, "rent");
		addEntry(-120_000, "groceries");

		const report = cashFlow({ grouping: "category" });
		expect(report).toMatchObject({
			totalIncome: 300_000,
			totalExpenses: 360_000,
			deficit: 60_000,
			surplus: 0,
			totalFlow: 360_000,
			savingsRate: -0.2,
		});
		expect(columns(report)).toEqual([
			[
				["Salary", 300_000, 83.3],
				["Deficit (From Cash / Savings)", 60_000, 16.7],
			],
			[["Cash Pool", 360_000, 100]],
			[
				["Rent", 240_000, 66.7],
				["Groceries", 120_000, 33.3],
			],
		]);
		expectConserved(report);
	});

	it("handles break-even, no income, no expenses and an empty period", () => {
		const empty = cashFlow();
		expect(empty).toMatchObject({
			totalIncome: 0,
			totalExpenses: 0,
			deficit: 0,
			surplus: 0,
			totalFlow: 0,
			savingsRate: null,
			nodes: [],
			links: [],
		});

		addEntry(-4_000);
		const noIncome = cashFlow();
		expect(noIncome).toMatchObject({ deficit: 4_000, savingsRate: null });
		expect(columns(noIncome)).toEqual([
			[["Deficit (From Cash / Savings)", 4_000, 100]],
			[["Cash Pool", 4_000, 100]],
			[["Uncategorized", 4_000, 100]],
		]);
		expectConserved(noIncome);

		addEntry(4_000, "salary");
		const breakEven = cashFlow();
		expect(breakEven).toMatchObject({ deficit: 0, surplus: 0 });
		expect(breakEven.savingsRate).toBe(0);
		expect(kinds(breakEven)).toEqual(["income", "pool", "category"]);
		expectConserved(breakEven);

		const onlyIncome = cashFlow({
			filters: { include: { categoryIds: ["salary"] } },
		});
		expect(onlyIncome).toMatchObject({ surplus: 4_000, savingsRate: 1 });
		expect(kinds(onlyIncome)).toEqual(["income", "pool", "savings"]);
		expectConserved(onlyIncome);
	});

	it("shows Forecast income by Category with Uncategorized Income, and none that nets negative", () => {
		addEntry(100_000, "salary");
		addEntry(2_000, "bonus");
		addEntry(-5_000, "bonus");
		addEntry(700);
		addEntry(300);
		addEntry(-250);

		const report = cashFlow();
		expect(columns(report)).toEqual([
			[
				["Salary", 100_000, 99],
				["Uncategorized Income", 1_000, 1],
			],
			[["Cash Pool", 101_000, 100]],
			[
				["Uncategorized", 250, 0.2],
				["Net Savings", 100_750, 99.8],
			],
		]);
		expect(report.totalIncome).toBe(101_000);
		expectConserved(report);
	});

	describe("Zero-Based income", () => {
		beforeEach(() => setMode("zero_based"));
		const income = () => columns(cashFlow())[0].map(([label]) => label);

		it("names the largest Payees, and rolls two or more others into Other Income", () => {
			addPayee("Acme", 300_000);
			addPayee("Beta", 90_000);
			addPayee("Tie B", 50_000);
			addPayee("Tie A", 50_000);
			addPayee("Delta", 20_000);
			expect(income()).toEqual(["Acme", "Beta", "Tie A", "Tie B", "Delta"]);

			// One more would hide a single Payee's name, so it is named instead.
			addPayee("Garage Sale", 12_000);
			expect(income().slice(4)).toEqual(["Delta", "Garage Sale"]);

			addEntry(8_000);
			// Income Categories mean nothing in this mode.
			addEntry(1_000, "salary");
			const report = cashFlow();
			expect(columns(report)[0]).toEqual([
				["Acme", 300_000, 56.6],
				["Beta", 90_000, 17],
				["Tie A", 50_000, 9.4],
				["Tie B", 50_000, 9.4],
				["Delta", 20_000, 3.8],
				["Other Income", 20_000, 3.8],
			]);
			expectConserved(report);
		});

		it("names income without a Payee, and ranks it by amount", () => {
			addEntry(9_000);
			addPayee("Acme", 4_000);
			addPayee("Beta", 9_000);
			expect(income()).toEqual(["Beta", "No Payee", "Acme"]);
		});
	});

	/** A March with every kind of line the report counts or leaves out. */
	function addMixedMonth() {
		addEntry(400_000, "salary");
		addEntry(5_000);
		addEntry(-90_000, "rent", { accountId: "visa" });
		addEntry(-10_000, "groceries", { date: "2026-02-28" });
		// A split counts its lines, never itself.
		const split = addEntry(-30_000, "rent", { payeeId: null });
		db.insert(schema.transactionSplit)
			.values(
				[
					["groceries", -22_000],
					["dining", -10_000],
					[null, 2_000],
				].map(([categoryId, amount], index) => ({
					id: `line-${index}`,
					transactionId: split,
					categoryId: categoryId as string | null,
					amount: Number(amount),
				})),
			)
			.run();
		addEntry(3_000, "supplies");
		addEntry(-1_500);

		addTransfer("checking", "savings", 60_000);
		addTransfer("checking", "visa", 45_000);
		addTransfer("checking", "house", 80_000);
		// Categorized, so the Budget Account side is spending (ADR-0002).
		addTransfer("checking", "house", 7_000, { categoryId: "utilities" });
		addEntry(-6_000, "pay-visa");
		addEntry(-99_000, "rent", { isHidden: true });
		addEntry(-12_345, "rent", { accountId: "house" });
		addEntry(1_000_000, null, { entryKind: "opening" });
	}

	function addPending(id: string, date: string, accountId = "checking") {
		db.insert(schema.bankConnection)
			.values({
				id: "bank",
				budgetId: "budget",
				provider: "simplefin",
				displayName: "Bank",
				encryptedCredentials: "x",
			})
			.onConflictDoNothing()
			.run();
		db.insert(schema.pendingTransaction)
			.values({
				id,
				accountId,
				bankConnectionId: "bank",
				externalTransactionId: id,
				date,
				amount: -77_777,
				firstSeenAt: now(),
				expiresAt: new Date("2026-05-01T00:00:00Z"),
			})
			.run();
	}

	it("counts Budget Account lines once, and reports how many it left out", () => {
		addMixedMonth();
		addPending("coffee", "2026-03-31");
		addPending("april", "2026-04-01");
		addPending("tracking", "2026-03-31", "house");

		const report = cashFlow({ grouping: "category" });
		expect(amounts(report).map((bands) => bands.slice(0, 5))).toEqual([
			[
				["Salary", 400_000],
				["Uncategorized Income", 7_000],
			],
			[["Cash Pool", 407_000]],
			[
				["Rent", 90_000],
				["Groceries", 22_000],
				["Dining", 10_000],
				["Utilities", 7_000],
				["Uncategorized", 1_500],
			],
		]);
		expect(report).toMatchObject({
			totalExpenses: 130_500,
			surplus: 276_500,
			excludedCounts: {
				// To savings and to the house, once each.
				transfers: 2,
				creditCardPayments: 2,
				pending: 1,
				hidden: 1,
				spendFromGoal: 0,
				spendFromGoalAmount: 0,
			},
		});
		expectConserved(report);
	});

	it("narrows every figure and excluded count by the filters", () => {
		addMixedMonth();
		addPending("coffee", "2026-03-31");

		const visa = cashFlow({ filters: { include: { accountIds: ["visa"] } } });
		expect(amounts(visa)).toEqual([
			[["Deficit (From Cash / Savings)", 90_000]],
			[["Cash Pool", 90_000]],
			[["Living", 90_000]],
		]);
		expect(visa.excludedCounts).toEqual({
			transfers: 0,
			creditCardPayments: 1,
			pending: 0,
			hidden: 0,
			spendFromGoal: 0,
			spendFromGoalAmount: 0,
		});

		const withoutFood = cashFlow({
			filters: { exclude: { categoryGroupIds: ["food"] } },
		});
		expect(withoutFood.totalExpenses).toBe(98_500);
		// A Category Group keeps its color whatever else is showing.
		const living = ({ nodes }: CashFlowReport) =>
			nodes.find(({ groupId }) => groupId === "living")?.color;
		expect(living(withoutFood)).toBe(living(cashFlow()));
		expect(living(withoutFood)).toMatch(/^var\(--/);
	});

	it.each([
		["forecast", "category_group", {}],
		["forecast", "category", {}],
		["forecast", "category", { exclude: { categoryIds: ["rent"] } }],
		["forecast", "category_group", { include: { accountIds: ["visa"] } }],
		["forecast", "group_to_category", {}],
		["forecast", "group_to_category", { exclude: { categoryIds: ["rent"] } }],
		["forecast", "flex_bucket", {}],
		["forecast", "flex_bucket", { includeSpendFromGoal: true }],
		["forecast", "flex_bucket", { include: { flexBuckets: ["flex"] } }],
		["zero_based", "category_group", {}],
		["zero_based", "category", { exclude: { payeeIds: ["acme"] } }],
		["zero_based", "group_to_category", {}],
	] as [BudgetMode, CashFlowGrouping, ReportFiltersInput][])(
		"drills down to each band's own lines, in %s mode by %s with filters %j",
		(mode, grouping, filters) => {
			setMode(mode);
			addMixedMonth();
			addEntry(-4_000, "bonus");
			spreadFlexBuckets();
			if (mode === "forecast") {
				addGoal();
				addEntry(-2_500, "dining", FROM_TRIP);
				// Refunded on balance only while its Goal purchase is left out.
				addEntry(-9_000, "supplies", FROM_TRIP);
			}
			for (const [index, name] of [
				"Acme",
				"Beta",
				"Coda",
				"Delta",
				"Echo",
				"Fox",
				"Golf",
			].entries()) {
				addPayee(name, 1_000 * (index + 1));
			}
			const report = cashFlow({ grouping, filters });
			expectConserved(report);

			const lines = (target: ReportDrillDownTargetInput) => {
				const { total, count } = reports().getDrillDown(
					"budget",
					MARCH,
					reportFiltersInput.parse(filters),
					{
						target: reportDrillDownTargetInput.parse(target),
						search: "",
						cursor: null,
					},
				);
				return { total, count };
			};
			const net = report.totalIncome - report.totalExpenses;
			const totalFor = ({ kind, amount }: CashFlowNode) =>
				kind === "pool" || kind === "deficit" ? net : amount;
			for (const node of report.nodes) {
				expect(lines(node.drillDown), node.label).toEqual({
					total: totalFor(node),
					count: node.transactionCount,
				});
			}
			for (const inflow of report.positiveInflowCategories) {
				expect(lines(inflow.drillDown), inflow.categoryName).toEqual({
					total: inflow.amount,
					count: inflow.transactionCount,
				});
			}
			// An isolated group's bands and ribbons list their own lines too.
			expect(report.groups).not.toHaveLength(0);
			for (const { group, categories, links } of report.groups) {
				for (const band of [group, ...categories, ...links]) {
					expect(lines(band.drillDown), band.label).toEqual({
						total: band.amount,
						count: band.transactionCount,
					});
				}
			}
			// A ribbon at the pool is its outer node's share of it.
			const byId = new Map(report.nodes.map((node) => [node.id, node]));
			for (const link of report.links) {
				const ends = [link.sourceId, link.targetId].map((id) => byId.get(id));
				if (!ends.some((node) => node?.kind === "pool")) {
					expect(lines(link.drillDown), link.label).toEqual({
						total: link.amount,
						count: link.transactionCount,
					});
					continue;
				}
				const outer = ends.find((node) => node?.kind !== "pool");
				expect(link).toMatchObject({
					amount: outer?.amount,
					transactionCount: outer?.transactionCount,
					drillDown: outer?.drillDown,
				});
			}
		},
	);

	it("worked example: lists only the smaller Payees behind Other Income, and both sides of a refund", () => {
		setMode("zero_based");
		for (const [name, income] of [
			["Acme", 300_000],
			["Beta", 90_000],
			["Coda", 50_000],
			["Delta", 25_000],
			["Echo", 15_000],
			["Garage Sale", 12_000],
		] as const) {
			addPayee(name, income);
		}
		addEntry(8_000);
		addEntry(-200_000, "rent");
		addEntry(-4_000, "supplies");
		addEntry(10_000, "supplies");
		const report = cashFlow({ grouping: "group_to_category" });
		const behind = (target: ReportDrillDownTargetInput | undefined) => {
			const { rows, total } = reports().getDrillDown(
				"budget",
				MARCH,
				reportFiltersInput.parse({}),
				{
					target: reportDrillDownTargetInput.parse(target),
					search: "",
					cursor: null,
				},
			);
			return {
				total,
				rows: rows
					.map(({ payeeName, amount }) => [payeeName, amount])
					.sort(([, a], [, b]) => Number(b) - Number(a)),
			};
		};

		const other = report.nodes.find(({ label }) => label === "Other Income");
		expect(other?.amount).toBe(20_000);
		expect(behind(other?.drillDown)).toEqual({
			total: 20_000,
			rows: [
				["Garage Sale", 12_000],
				[null, 8_000],
			],
		});
		const [refunded] = report.positiveInflowCategories;
		expect(behind(refunded.drillDown)).toEqual({
			total: 6_000,
			rows: [
				[null, 10_000],
				[null, -4_000],
			],
		});
	});

	it("compares income, expenses and net with an earlier period, under the same filters", () => {
		addEntry(100_000, "salary", { date: "2026-02-10" });
		addEntry(-90_000, "rent", { date: "2026-02-11" });
		addEntry(-500, "dining", { date: "2026-02-11" });
		addEntry(200_000, "salary");
		addEntry(-100_000, "rent");
		expect(cashFlow().comparison).toBeUndefined();
		expect(
			cashFlow({
				comparison: "prior_period",
				filters: { exclude: { categoryIds: ["dining"] } },
			}).comparison,
		).toMatchObject({
			status: "compared",
			current: { income: 200_000, expenses: 100_000, net: 100_000 },
			earlier: { income: 100_000, expenses: 90_000, net: 10_000 },
		});
	});

	it("worked example: groups by Flex Bucket, with Spend from Goal out and then in", () => {
		db.insert(schema.categoryGroup)
			.values([
				{
					id: "home",
					budgetId: "budget",
					name: "Home",
					budgetingScope: "by_group",
					flexBucket: "fixed",
				},
				{ id: "lifestyle", budgetId: "budget", name: "Lifestyle" },
			])
			.run();
		db.insert(schema.category)
			.values([
				{
					id: "home-rent",
					groupId: "home",
					name: "Rent",
					// Dormant: the group plans as one.
					flexBucket: "flex",
				},
				{
					id: "eating-out",
					groupId: "lifestyle",
					name: "Dining",
					flexBucket: "flex",
				},
				{
					id: "travel",
					groupId: "lifestyle",
					name: "Travel",
					flexBucket: "non_monthly",
				},
				{
					id: "clothing",
					groupId: "lifestyle",
					name: "Clothing",
					flexBucket: "flex",
				},
			])
			.run();
		addGoal();
		addEntry(400_000, "salary");
		addEntry(-220_000, "home-rent");
		addEntry(-120_000, "eating-out");
		addEntry(-100_000, "travel", FROM_TRIP);
		addEntry(-15_000, "clothing");
		addEntry(25_000, "clothing");
		const clothing = [
			{ categoryName: "Clothing", groupName: "Lifestyle", amount: 10_000 },
		];
		const ribbons = ({ links }: CashFlowReport) =>
			links.map(({ label, amount }) => [label, amount]);

		const without = cashFlow({ grouping: "flex_bucket" });
		expect(without).toMatchObject({
			totalIncome: 400_000,
			totalExpenses: 340_000,
			surplus: 60_000,
			deficit: 0,
			savingsRate: 0.15,
			positiveInflowCategories: clothing,
			excludedCounts: { spendFromGoal: 1, spendFromGoalAmount: 100_000 },
		});
		expect(amounts(without)).toEqual([
			[["Salary", 400_000]],
			[["Cash Pool", 400_000]],
			[
				["Fixed", 220_000],
				["Flex", 120_000],
			],
			[
				["Home", 220_000],
				["Lifestyle", 120_000],
				["Net Savings", 60_000],
			],
		]);
		expect(ribbons(without)).toEqual([
			["Salary → Cash Pool", 400_000],
			["Cash Pool → Fixed", 220_000],
			["Cash Pool → Flex", 120_000],
			["Cash Pool → Net Savings", 60_000],
			["Fixed → Home", 220_000],
			["Flex → Lifestyle", 120_000],
		]);
		expectConserved(without);

		const included = cashFlow({
			grouping: "flex_bucket",
			filters: { includeSpendFromGoal: true },
		});
		expect(included).toMatchObject({
			totalIncome: 400_000,
			totalExpenses: 440_000,
			surplus: 0,
			deficit: 40_000,
			savingsRate: -0.1,
			positiveInflowCategories: clothing,
			excludedCounts: { spendFromGoal: 0, spendFromGoalAmount: 0 },
		});
		expect(amounts(included)).toEqual([
			[
				["Salary", 400_000],
				["Deficit (From Cash / Savings)", 40_000],
			],
			[["Cash Pool", 440_000]],
			[
				["Fixed", 220_000],
				["Non-Monthly", 100_000],
				["Flex", 120_000],
			],
			[
				["Home", 220_000],
				["Lifestyle", 220_000],
			],
		]);
		// Lifestyle fans in from both of its buckets.
		expect(ribbons(included).slice(-3)).toEqual([
			["Fixed → Home", 220_000],
			["Non-Monthly → Lifestyle", 100_000],
			["Flex → Lifestyle", 120_000],
		]);
		expectConserved(included);
	});

	it("sends Uncategorized spending past the Flex Buckets, which it has none of", () => {
		addEntry(50_000, "salary");
		addEntry(-20_000, "groceries");
		addEntry(-5_000);
		const report = cashFlow({ grouping: "flex_bucket" });
		expect(amounts(report).slice(2)).toEqual([
			[["Flex", 20_000]],
			[
				["Food", 20_000],
				["Uncategorized", 5_000],
				["Net Savings", 25_000],
			],
		]);
		expect(report.links.map(({ label }) => label)).toContain(
			"Cash Pool → Uncategorized",
		);
		expectConserved(report);
	});

	it("refuses Flex Bucket grouping and Include Spend from Goal in Zero-Based Mode", () => {
		setMode("zero_based");
		expect(() => cashFlow({ grouping: "flex_bucket" })).toThrow(
			expect.objectContaining({
				status: 422,
				message: "Flex Bucket grouping is only available in Forecast Mode",
			}),
		);
		expect(() => cashFlow({ filters: { includeSpendFromGoal: true } })).toThrow(
			expect.objectContaining({ status: 422 }),
		);
	});

	it("counts each Spend from Goal purchase it leaves out, split lines apart, under the filters", () => {
		addGoal();
		addEntry(-8_000, "dining", FROM_TRIP);
		const split = addEntry(-6_000, null);
		db.insert(schema.transactionSplit)
			.values(
				[
					{ id: "a", categoryId: "dining", amount: -1_000, ...FROM_TRIP },
					{ id: "b", categoryId: "groceries", amount: -2_000, ...FROM_TRIP },
					{ id: "c", categoryId: "groceries", amount: -3_000 },
				].map((line) => ({ ...line, transactionId: split })),
			)
			.run();
		// Neither is left out for its Goal: one is hidden, one a contribution.
		addEntry(-500, "dining", { ...FROM_TRIP, isHidden: true });
		addEntry(900, "salary", { goalId: "trip", goalLinkKind: "contribution" });

		const report = cashFlow();
		expect(report.totalExpenses).toBe(3_000);
		expect(report.excludedCounts).toMatchObject({
			hidden: 1,
			spendFromGoal: 3,
			spendFromGoalAmount: 11_000,
		});
		expect(
			cashFlow({ filters: { include: { categoryIds: ["groceries"] } } })
				.excludedCounts,
		).toMatchObject({ spendFromGoal: 1, spendFromGoalAmount: 2_000 });

		const included = cashFlow({ filters: { includeSpendFromGoal: true } });
		expect(included.totalExpenses).toBe(14_000);
		expect(included.excludedCounts).toMatchObject({
			spendFromGoal: 0,
			spendFromGoalAmount: 0,
		});
	});

	it("counts a transfer once, as hidden when either of its sides is", () => {
		const hide = (...ids: string[]) => {
			for (const id of ids) {
				db.update(schema.transaction)
					.set({ isHidden: true })
					.where(eq(schema.transaction.id, id))
					.run();
			}
		};
		addTransfer("checking", "savings", 1_000);
		hide(`out-${entries}`, `into-${entries}`);
		addTransfer("checking", "savings", 2_000);
		hide(`into-${entries}`);
		addTransfer("checking", "visa", 3_000);
		hide(`out-${entries}`);
		addTransfer("checking", "savings", 4_000);
		expect(cashFlow().excludedCounts).toMatchObject({
			transfers: 1,
			creditCardPayments: 0,
			hidden: 3,
		});
	});

	it("says when only Spend from Goal is left out", () => {
		addGoal();
		addEntry(-8_000, "dining", FROM_TRIP);
		const filters = { include: { goalIds: ["trip"] } };
		expect(cashFlow({ filters })).toMatchObject({
			totalFlow: 0,
			spendFromGoalHidden: true,
		});
		const included = cashFlow({
			filters: { ...filters, includeSpendFromGoal: true },
		});
		expect(included.totalExpenses).toBe(8_000);
		expect(included.spendFromGoalHidden).toBeUndefined();
	});
});

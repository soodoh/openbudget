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
		[0, 1, 2].map((column) =>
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
			if (node.column === 0 || node === pool) {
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
		["zero_based", "category_group", {}],
		["zero_based", "category", { exclude: { payeeIds: ["acme"] } }],
	] as [BudgetMode, CashFlowGrouping, ReportFiltersInput][])(
		"drills down to each band's own lines, in %s mode by %s with filters %j",
		(mode, grouping, filters) => {
			setMode(mode);
			addMixedMonth();
			addEntry(-4_000, "bonus");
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
			// A ribbon is its outer node's share of the pool.
			const byId = new Map(report.nodes.map((node) => [node.id, node]));
			for (const link of report.links) {
				const outer = [link.sourceId, link.targetId]
					.map((id) => byId.get(id))
					.find((node) => node?.kind !== "pool");
				expect(link).toMatchObject({
					amount: outer?.amount,
					transactionCount: outer?.transactionCount,
					drillDown: outer?.drillDown,
				});
			}
		},
	);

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

	it("says when only Spend from Goal is left out", () => {
		db.insert(schema.goal)
			.values({
				id: "trip",
				budgetId: "budget",
				name: "Trip",
				kind: "save_up",
				targetAmount: 100_000,
			})
			.run();
		addEntry(-8_000, "dining", {
			goalId: "trip",
			goalLinkKind: "spend_from_goal",
		});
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

import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import {
	type ReportDrillDownTargetInput,
	reportDrillDownTargetInput,
} from "@/lib/contracts/report-drill-down";
import {
	type ReportFiltersInput,
	reportFiltersInput,
} from "@/lib/contracts/report-filters";
import {
	monthsReportPeriod,
	type ReportPeriod,
} from "@/lib/contracts/report-period";
import { ReportService } from "@/lib/services/report-service";
import { createTestDb } from "../test-utils";

const MARCH = monthsReportPeriod("2026-03", "2026-03");

describe("ReportService drill-down", () => {
	let db: BunSQLiteDatabase<typeof schema>;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "user", name: "Ana", email: "ana@example.com" })
			.run();
		db.insert(schema.budget)
			.values(
				["budget", "other"].map((id) => ({
					id,
					name: id,
					currency: "USD",
					createdBy: "user",
				})),
			)
			.run();
		db.insert(schema.financialAccount)
			.values([
				{
					id: "checking",
					budgetId: "budget",
					name: "Checking",
					type: "checking",
				},
				{ id: "visa", budgetId: "budget", name: "Visa", type: "credit_card" },
				{
					id: "house",
					budgetId: "budget",
					name: "House",
					type: "real_estate",
					onBudget: false,
				},
			])
			.run();
		db.insert(schema.categoryGroup)
			.values([
				{ id: "pay", budgetId: "budget", name: "Pay", kind: "income" },
				{ id: "food", budgetId: "budget", name: "Food" },
				{ id: "home", budgetId: "budget", name: "Home" },
				{ id: "other-group", budgetId: "other", name: "Other" },
			])
			.run();
		db.insert(schema.category)
			.values([
				{ id: "salary", groupId: "pay", name: "Salary" },
				{ id: "groceries", groupId: "food", name: "Groceries" },
				{ id: "dining", groupId: "food", name: "Dining" },
				{ id: "rent", groupId: "home", name: "Rent" },
				{ id: "other-category", groupId: "other-group", name: "Other" },
			])
			.run();
		db.insert(schema.payee)
			.values([
				{ id: "store-a", budgetId: "budget", name: "Store A" },
				{ id: "store-b", budgetId: "budget", name: "Store B" },
			])
			.run();
		db.insert(schema.tag)
			.values(
				["trip", "gift"].map((id) => ({ id, budgetId: "budget", name: id })),
			)
			.run();
	});

	function addEntry(
		id: string,
		amount: number,
		entry: Partial<typeof schema.transaction.$inferInsert> = {},
	) {
		db.insert(schema.transaction)
			.values({
				id,
				accountId: "checking",
				date: "2026-03-10",
				amount,
				...entry,
			})
			.run();
	}

	function addSplit(
		transactionId: string,
		id: string,
		amount: number,
		line: Partial<typeof schema.transactionSplit.$inferInsert> = {},
	) {
		db.insert(schema.transactionSplit)
			.values({ id, transactionId, amount, ...line })
			.run();
	}

	/** The ticket's March 2026 ledger. */
	function addWorkedExample() {
		const groceries = { categoryId: "groceries", payeeId: "store-a" };
		addEntry("bought", -10_000, { ...groceries, date: "2026-03-12" });
		addEntry("refund", 3_000, { ...groceries, date: "2026-03-11" });
		addEntry("store-b", -4_000, { ...groceries, payeeId: "store-b" });
		addEntry("hidden", -1_500, { ...groceries, isHidden: true });
		addEntry("mixed", -5_000, { payeeId: "store-a", date: "2026-03-05" });
		addSplit("mixed", "mixed-food", -2_000, { categoryId: "groceries" });
		addSplit("mixed", "mixed-rent", -3_000, { categoryId: "rent" });
	}

	function drillDown(
		target: ReportDrillDownTargetInput,
		{
			filters = {},
			period = MARCH,
			search = "",
			cursor = null,
		}: {
			filters?: ReportFiltersInput;
			period?: ReportPeriod;
			search?: string;
			cursor?: string | null;
		} = {},
	) {
		return new ReportService(db).getDrillDown(
			"budget",
			period,
			reportFiltersInput.parse(filters),
			{ target: reportDrillDownTargetInput.parse(target), search, cursor },
		);
	}

	const category = (id: string | null): ReportDrillDownTargetInput => ({
		role: "expense",
		filters: { include: { categoryIds: [id] } },
	});
	const ids = ({ rows }: { rows: { id: string }[] }) =>
		rows.map(({ id }) => id);

	it("worked example: Groceries $90 is the purchase, the refund and the split line", () => {
		addWorkedExample();
		const filters = { exclude: { payeeIds: ["store-b"] } };

		const spending = new ReportService(db).getSpendingBreakdown(
			"budget",
			MARCH,
			reportFiltersInput.parse(filters),
		);
		expect(spending.items).toContainEqual({
			categoryId: "groceries",
			categoryName: "Groceries",
			amount: 9_000,
		});

		const result = drillDown(category("groceries"), { filters });
		expect(result).toMatchObject({
			startDate: "2026-03-01",
			endDate: "2026-03-31",
			total: 9_000,
			count: 3,
			matchCount: 3,
			nextCursor: null,
		});
		expect(
			result.rows.map(({ transactionId, splitId, amount }) => ({
				transactionId,
				splitId,
				amount,
			})),
		).toEqual([
			{ transactionId: "bought", splitId: null, amount: -10_000 },
			{ transactionId: "refund", splitId: null, amount: 3_000 },
			{ transactionId: "mixed", splitId: "mixed-food", amount: -2_000 },
		]);
	});

	describe("Positive Inflow Categories", () => {
		const JANUARY = monthsReportPeriod("2026-01", "2026-01");
		const january = (categoryId: string, payeeId = "store-a") => ({
			categoryId,
			payeeId,
			date: "2026-01-10",
		});

		/** Groceries spent $600; Dining spent $150 and was refunded $190. */
		function addRefundExample() {
			addEntry("groceries", -60_000, january("groceries"));
			addEntry("dinner", -15_000, january("dining"));
			addEntry("dinner-refund", 19_000, january("dining", "store-b"));
		}

		function spendingBreakdown(filters: ReportFiltersInput = {}) {
			return new ReportService(db).getSpendingBreakdown(
				"budget",
				JANUARY,
				reportFiltersInput.parse(filters),
			);
		}

		const inflow = (id: string): ReportDrillDownTargetInput => ({
			role: "net_inflow",
			filters: { include: { categoryIds: [id] } },
		});

		it("worked example: Dining is a $40 inflow until the refund's Payee is excluded", () => {
			addRefundExample();

			expect(spendingBreakdown()).toMatchObject({
				total: 60_000,
				items: [{ categoryId: "groceries", amount: 60_000 }],
				positiveInflowCategories: [
					{
						categoryId: "dining",
						categoryName: "Dining",
						groupName: "Food",
						amount: 4_000,
					},
				],
			});
			const lines = drillDown(inflow("dining"), { period: JANUARY });
			expect(lines).toMatchObject({ total: 4_000, count: 2 });
			expect(ids(lines).sort()).toEqual(["dinner", "dinner-refund"]);

			expect(
				spendingBreakdown({ exclude: { payeeIds: ["store-b"] } }),
			).toMatchObject({
				total: 75_000,
				items: [
					{ categoryId: "groceries", amount: 60_000 },
					{ categoryId: "dining", amount: 15_000 },
				],
				positiveInflowCategories: [],
			});
		});

		it("lists them largest first, then by name, with split refunds and hidden lines left out", () => {
			addEntry("rent-refund", 5_000, january("rent"));
			addEntry("split", 7_000, { date: "2026-01-10" });
			addSplit("split", "split-dining", 5_000, { categoryId: "dining" });
			addSplit("split", "split-groceries", 2_000, { categoryId: "groceries" });
			addEntry("more-groceries", 7_000, january("groceries"));
			addEntry("hidden", 90_000, { ...january("rent"), isHidden: true });

			const report = spendingBreakdown();

			expect(report.total).toBe(0);
			expect(report.items).toEqual([]);
			expect(
				report.positiveInflowCategories.map(({ categoryId, amount }) => [
					categoryId,
					amount,
				]),
			).toEqual([
				["groceries", 9_000],
				["dining", 5_000],
				["rent", 5_000],
			]);
		});

		it.each(["zero_based", "forecast"] as const)(
			"never lists income Categories or uncategorized inflows in %s mode",
			(mode) => {
				db.update(schema.budget)
					.set({ mode })
					.where(eq(schema.budget.id, "budget"))
					.run();
				addEntry("paycheck", 300_000, january("salary"));
				addEntry("gift", 2_000, { date: "2026-01-10" });
				addEntry("fee", -500, { date: "2026-01-10" });

				expect(spendingBreakdown().positiveInflowCategories).toEqual([]);
			},
		);
	});

	it.each(["zero_based", "forecast"] as const)(
		"totals every connected figure as the reports do in %s mode",
		(mode) => {
			db.update(schema.budget)
				.set({ mode })
				.where(eq(schema.budget.id, "budget"))
				.run();
			addWorkedExample();
			addEntry("pay", 400_000, { categoryId: "salary" });
			addEntry("gift", 20_000);
			addEntry("uncategorized", -700);
			// Dining nets to a refund, so Total Spending leaves it out.
			addEntry("dinner", -1_000, { categoryId: "dining" });
			addEntry("dinner-refund", 6_000, { categoryId: "dining" });
			addEntry("april", -900, { categoryId: "rent", date: "2026-04-02" });
			// Uncategorized money moved to a Tracking Account counts nowhere.
			addEntry("to-house", -8_000, { transferTransactionId: "from-checking" });
			addEntry("from-checking", 8_000, {
				accountId: "house",
				transferTransactionId: "to-house",
			});
			const period: ReportPeriod = {
				kind: "fixed",
				startDate: "2026-03-05",
				endDate: "2026-04-30",
			};
			const reports = new ReportService(db);

			const spending = reports.getSpendingBreakdown("budget", period);
			expect(spending.items.map(({ categoryId }) => categoryId)).toEqual([
				"groceries",
				"rent",
				null,
			]);
			for (const { categoryId, amount } of spending.items) {
				expect(drillDown(category(categoryId), { period }).total).toBe(amount);
			}
			const total = drillDown({ role: "net_spending" }, { period });
			expect(total.total).toBe(spending.total);
			expect(ids(total)).not.toContain("dinner");

			const { rows } = reports.getIncomeExpense("budget", period);
			expect(rows.map(({ net }) => net)).not.toContain(0);
			for (const { month, income, expenses, net } of rows) {
				const figure = (role?: "income" | "expense") =>
					drillDown({ month, role }, { period }).total;
				expect(figure("income")).toBe(income);
				expect(figure("expense")).toBe(expenses);
				expect(figure()).toBe(net);
			}
			expect(ids(drillDown({}, { period }))).not.toContain("to-house");
		},
	);

	it("narrows by Category Group and Payee within the active filters", () => {
		addWorkedExample();

		expect(
			ids(
				drillDown(
					{
						filters: {
							include: { categoryGroupIds: ["food"], payeeIds: ["store-a"] },
						},
					},
					{ filters: { exclude: { categoryIds: ["rent"] } } },
				),
			),
		).toEqual(["bought", "refund", "mixed-food"]);
		// The target never widens what the filters leave.
		expect(
			drillDown(category("groceries"), {
				filters: { include: { categoryIds: ["rent"] } },
			}),
		).toMatchObject({ total: 0, count: 0, rows: [] });
	});

	it("matches the report under Tag and Member Attribution filters", () => {
		db.insert(schema.budgetMember)
			.values({ id: "ana", budgetId: "budget", userId: "user", role: "owner" })
			.run();
		const ana = { attributedUserId: "user" };
		addEntry("trip", -10_000);
		addSplit("trip", "trip-food", -6_000, { ...ana, categoryId: "groceries" });
		addSplit("trip", "trip-gift", -3_000, { ...ana, categoryId: "dining" });
		addSplit("trip", "trip-shared", -1_000, { categoryId: "dining" });
		addEntry("tagged", -2_500, { ...ana, categoryId: "dining" });
		addEntry("untagged", -4_000, { ...ana, categoryId: "dining" });
		db.insert(schema.transactionTag)
			.values(
				["trip", "tagged"].map((transactionId) => ({
					transactionId,
					tagId: "trip",
				})),
			)
			.run();
		db.insert(schema.transactionSplitTag)
			.values({ splitId: "trip-gift", tagId: "gift" })
			.run();
		const filters: ReportFiltersInput = {
			include: { attributedUserIds: ["user"], tagIds: ["trip"] },
			exclude: { tagIds: ["gift"] },
			tagMatch: "all",
		};

		const { total } = new ReportService(db).getSpendingBreakdown(
			"budget",
			MARCH,
			reportFiltersInput.parse(filters),
		);
		expect(total).toBe(8_500);
		const result = drillDown({ role: "net_spending" }, { filters });
		expect(result.total).toBe(8_500);
		expect(ids(result).sort()).toEqual(["tagged", "trip-food"]);
		expect(ids(drillDown(category("dining"), { filters }))).toEqual(["tagged"]);
	});

	it("describes each line, with a split line's own details before its parent's", () => {
		addEntry("mixed", -5_000, {
			accountId: "visa",
			payeeId: "store-a",
			memo: "Weekly shop",
			reviewStatus: "needs_review",
		});
		addSplit("mixed", "line-1", -2_000, {
			categoryId: "groceries",
			payeeId: "store-b",
			memo: "Fruit",
		});
		addSplit("mixed", "line-2", -3_000);
		db.insert(schema.transactionTag)
			.values({ transactionId: "mixed", tagId: "trip" })
			.run();
		db.insert(schema.transactionSplitTag)
			.values(["trip", "gift"].map((tagId) => ({ splitId: "line-1", tagId })))
			.run();

		const { rows } = drillDown({ role: "expense" });
		expect(rows).toEqual([
			{
				id: "line-1",
				transactionId: "mixed",
				splitId: "line-1",
				date: "2026-03-10",
				accountId: "visa",
				accountName: "Visa",
				payeeName: "Store B",
				isTransfer: false,
				categoryName: "Groceries",
				memo: "Fruit",
				amount: -2_000,
				reviewStatus: "needs_review",
				goalLink: null,
				tags: expect.any(Array),
			},
			expect.objectContaining({
				id: "line-2",
				payeeName: "Store A",
				categoryName: null,
				memo: "Weekly shop",
				reviewStatus: "needs_review",
			}),
		]);
		expect(rows.map(({ tags }) => tags.map(({ id }) => id).sort())).toEqual([
			["gift", "trip"],
			["trip"],
		]);
	});

	it("pages a large target, newest first, with the total and count of all of it", () => {
		for (let index = 0; index < 120; index++) {
			addEntry(`entry-${String(index).padStart(3, "0")}`, -100, {
				categoryId: "groceries",
				memo: index === 0 ? "Oldest" : null,
				date: index < 60 ? "2026-03-01" : "2026-03-02",
				createdAt: new Date(1_000 + Math.floor(index / 7)),
			});
		}
		const seen: string[] = [];
		let cursor: string | null = null;
		do {
			const page = drillDown(category("groceries"), { cursor });
			expect(page).toMatchObject({ total: 12_000, count: 120 });
			expect(page.rows.length).toBeLessThanOrEqual(50);
			seen.push(...ids(page));
			cursor = page.nextCursor;
		} while (cursor !== null);
		expect(seen).toEqual(
			Array.from(
				{ length: 120 },
				(_, index) => `entry-${String(119 - index).padStart(3, "0")}`,
			),
		);

		// Search reaches rows past the first page; the target's total stays.
		expect(
			drillDown(category("groceries"), { search: " oldest " }),
		).toMatchObject({
			total: 12_000,
			count: 120,
			matchCount: 1,
			rows: [{ id: "entry-000" }],
			nextCursor: null,
		});
	});

	it("continues after a cursor whose row has been deleted", () => {
		for (let index = 0; index < 52; index++) {
			addEntry(`entry-${String(index).padStart(3, "0")}`, -100, {
				createdAt: new Date(1_000),
			});
		}
		const first = drillDown({});
		expect(ids(first).at(-1)).toBe("entry-002");
		db.delete(schema.transaction)
			.where(eq(schema.transaction.id, "entry-002"))
			.run();
		expect(ids(drillDown({}, { cursor: first.nextCursor }))).toEqual([
			"entry-001",
			"entry-000",
		]);
	});

	it("searches Payee, Category, account, memo and Tag, ignoring case", () => {
		addWorkedExample();
		addEntry("fees", -300, { accountId: "visa", memo: "Late 50% FEE" });
		db.insert(schema.transactionTag)
			.values({ transactionId: "refund", tagId: "gift" })
			.run();
		const found = (search: string) => ids(drillDown({}, { search })).sort();

		expect(found("STORE B")).toEqual(["store-b"]);
		expect(found("rent")).toEqual(["mixed-rent"]);
		expect(found("visa")).toEqual(["fees"]);
		expect(found("50% fee")).toEqual(["fees"]);
		expect(found("gift")).toEqual(["refund"]);
		expect(found("nothing like this")).toEqual([]);
	});

	it("refuses other Budgets' IDs in the target and a malformed cursor", () => {
		expect(() => drillDown(category("other-category"))).toThrow(
			expect.objectContaining({ status: 404, message: "Category not found" }),
		);
		expect(() => drillDown({}, { cursor: "nonsense" })).toThrow(
			expect.objectContaining({
				status: 400,
				message: "Invalid pagination cursor",
			}),
		);
	});
});

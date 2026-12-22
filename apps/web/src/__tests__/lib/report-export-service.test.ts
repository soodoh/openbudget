import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { EXPORTS_DISABLED_MESSAGE } from "@/lib/contracts/export";
import {
	REPORT_EXPORT_FORMATS,
	type ReportExportFormat,
} from "@/lib/contracts/report-export";
import { reportFiltersInput } from "@/lib/contracts/report-filters";
import { monthsReportPeriod } from "@/lib/contracts/report-period";
import { parseCsv } from "@/lib/services/import-service";
import {
	type ReportExportRequest,
	ReportExportService,
} from "@/lib/services/report-export-service";
import { ReportService } from "@/lib/services/report-service";
import { UserSettingsService } from "@/lib/services/user-settings-service";
import { createTestDb } from "../test-utils";

const JANUARY = monthsReportPeriod("2026-01", "2026-01");
const PAYEE_NAME = '=SUM(A1)\t"Bonus"';

let db: BunSQLiteDatabase<typeof schema>;

beforeEach(() => {
	db = createTestDb();
	db.insert(schema.user)
		.values({ id: "user", name: "Ana", email: "ana@example.com" })
		.run();
});

function addBudget(currency = "USD") {
	db.insert(schema.budget)
		.values({ id: "budget", name: "Budget", currency, createdBy: "user" })
		.run();
	db.insert(schema.financialAccount)
		.values({
			id: "checking",
			budgetId: "budget",
			name: "Checking",
			type: "checking",
		})
		.run();
}

function addPayee(id: string, name: string) {
	db.insert(schema.payee).values({ id, name, budgetId: "budget" }).run();
}

function addEntry(
	id: string,
	amount: number,
	entry: Partial<typeof schema.transaction.$inferInsert> = {},
) {
	db.insert(schema.transaction)
		.values({
			id,
			accountId: "checking",
			date: "2026-01-10",
			amount,
			...entry,
		})
		.run();
}

async function exportReport(request: Partial<ReportExportRequest>) {
	const format: ReportExportFormat = request.format ?? "csv";
	// Today is March 15th: January and February have ended.
	const reports = new ReportService(
		db,
		undefined,
		undefined,
		() => new Date("2026-03-15T12:00:00Z"),
	);
	const service = new ReportExportService(db, reports);
	const file = await service.export("budget", "user", {
		report: "income_expense",
		period: JANUARY,
		filters: reportFiltersInput.parse({}),
		grouping: "category",
		includeCurrentMonth: false,
		...request,
		format,
	});
	return {
		...file,
		rows: parseCsv(file.body, { delimiter: format === "tsv" ? "\t" : "," }),
	};
}

describe("Income vs. Expense export", () => {
	it.each(REPORT_EXPORT_FORMATS)(
		"worked example: keeps a hostile Payee name in one inert cell of the %s",
		async (format) => {
			addBudget();
			addPayee("formula", PAYEE_NAME);
			addPayee("acme", "Acme");
			addEntry("bonus", 123_450, { payeeId: "formula" });
			addEntry("salary", 500_000, { payeeId: "acme" });

			const { rows, body, filename } = await exportReport({
				format,
				filters: reportFiltersInput.parse({
					exclude: { payeeIds: ["acme"] },
				}),
			});

			expect(rows[0]).toEqual([
				"Section",
				"Category Group",
				"Name",
				"2026-01",
				"Total",
				"Average",
			]);
			expect(rows.filter(([section]) => section === "Income")).toEqual([
				["Income", "", `'${PAYEE_NAME}`, "1234.50", "1234.50", "1234.50"],
			]);
			expect(rows.every((row) => row.length === 6)).toBe(true);
			expect(body).not.toContain("Acme");
			expect(filename).toBe(
				`income-vs-expense-2026-01-01-to-2026-01-31.${format}`,
			);
		},
	);
});

/** An Everyday group with Groceries and Dining, beside an income group. */
function addCategories() {
	db.insert(schema.categoryGroup)
		.values([
			{ id: "everyday", budgetId: "budget", name: "Everyday" },
			{ id: "pay", budgetId: "budget", name: "Pay", kind: "income" },
		])
		.run();
	db.insert(schema.category)
		.values([
			{ id: "groceries", groupId: "everyday", name: "Groceries", sortOrder: 0 },
			{ id: "dining", groupId: "everyday", name: "Dining", sortOrder: 1 },
			{ id: "salary", groupId: "pay", name: "Salary" },
		])
		.run();
}

const QUARTER = monthsReportPeriod("2026-01", "2026-03");

describe("Spending Breakdown export", () => {
	it("lists groups, shares and Positive Inflow Categories apart", async () => {
		addBudget();
		addCategories();
		addEntry("shop", -123_450_00, { categoryId: "groceries" });
		addEntry("cash", -41_150_00);
		addEntry("refund", 1_05, { categoryId: "dining" });

		const { rows, filename } = await exportReport({
			report: "spending_breakdown",
		});

		expect(rows).toEqual([
			["Section", "Category Group", "Category", "Share", "Amount"],
			["Spending", "Everyday", "Groceries", "75%", "123450.00"],
			["Spending", "", "Uncategorized", "25%", "41150.00"],
			["Total Spending", "", "", "100%", "164600.00"],
			["Positive Inflow Categories", "Everyday", "Dining", "", "1.05"],
		]);
		expect(filename).toBe("spending-breakdown-2026-01-01-to-2026-01-31.csv");
	});
});

describe("Spending Trends export", () => {
	it("writes zero-decimal and negative amounts by month, with totals", async () => {
		addBudget("JPY");
		addCategories();
		addEntry("shop", -1500, { categoryId: "groceries" });
		addEntry("refund", 200, { categoryId: "dining", date: "2026-02-03" });
		addEntry("cash", -5, { date: "2026-03-01" });

		const { rows } = await exportReport({
			report: "spending_trends",
			period: QUARTER,
		});

		expect(rows).toEqual([
			[
				"Section",
				"Category Group",
				"Category",
				"2026-01",
				"2026-02",
				"2026-03",
				"Total",
			],
			["Category Group", "Everyday", "", "1500", "-200", "0", "1300"],
			["Category", "Everyday", "Groceries", "1500", "0", "0", "1500"],
			["Category", "Everyday", "Dining", "0", "-200", "0", "-200"],
			["Category Group", "Uncategorized", "", "0", "0", "5", "5"],
			["Category", "Uncategorized", "Uncategorized", "0", "0", "5", "5"],
			["Total", "", "", "1500", "-200", "5", "1305"],
		]);
	});
});

describe("Income vs. Expense export matrix", () => {
	beforeEach(() => {
		addBudget();
		addCategories();
		addPayee("acme", "Acme");
		addEntry("salary", 300_00, { payeeId: "acme" });
		addEntry("shop", -10_01, { categoryId: "groceries" });
		addEntry("refund", 4_00, { categoryId: "dining", date: "2026-02-03" });
		addEntry("cash", -9_00, { date: "2026-03-01" });
	});

	it.each([
		// January and February only: -4.00 / 2 and 10.01 / 2, halves away from zero.
		[false, ["150.00", "150.00", "5.01", "-2.00", "3.01", "0.00"]],
		[true, ["100.00", "100.00", "3.34", "-1.33", "2.00", "3.00"]],
	])(
		"lists every row, averaging with Include current month %s",
		async (includeCurrentMonth, averages) => {
			const { rows } = await exportReport({
				period: QUARTER,
				includeCurrentMonth,
			});

			const [payee, income, groceries, dining, group, uncategorized] = averages;
			expect(
				rows.map((row) => [...row.slice(0, 3), ...row.slice(3, -1)]),
			).toEqual([
				[
					"Section",
					"Category Group",
					"Name",
					"2026-01",
					"2026-02",
					"2026-03",
					"Total",
				],
				["Income", "", "Acme", "300.00", "0.00", "0.00", "300.00"],
				["Total Income", "", "", "300.00", "0.00", "0.00", "300.00"],
				["Expenses", "Everyday", "", "10.01", "-4.00", "0.00", "6.01"],
				["Expenses", "Everyday", "Groceries", "10.01", "0.00", "0.00", "10.01"],
				["Expenses", "Everyday", "Dining", "0.00", "-4.00", "0.00", "-4.00"],
				["Expenses", "", "Uncategorized", "0.00", "0.00", "9.00", "9.00"],
				["Total Expenses", "", "", "10.01", "-4.00", "9.00", "15.01"],
				["Net", "", "", "289.99", "4.00", "-9.00", "284.99"],
			]);
			expect(rows.slice(1, 7).map((row) => row.at(-1))).toEqual([
				payee,
				income,
				group,
				groceries,
				dining,
				uncategorized,
			]);
		},
	);

	it("groups Forecast Mode income as asked", async () => {
		db.update(schema.budget).set({ mode: "forecast" }).run();
		db.update(schema.transaction)
			.set({ categoryId: "salary" })
			.where(eq(schema.transaction.id, "salary"))
			.run();

		const income = async (grouping: "category" | "payee") => {
			const { rows } = await exportReport({ grouping });
			return rows.filter(([section]) => section === "Income").map((r) => r[2]);
		};

		expect(await income("category")).toEqual(["Salary"]);
		expect(await income("payee")).toEqual(["Acme"]);
	});
});

describe("Net Worth export", () => {
	it("writes each point, Today included, with its family breakdown", async () => {
		addBudget();
		db.insert(schema.financialAccount)
			.values({
				id: "visa",
				budgetId: "budget",
				name: "Visa",
				type: "credit_card",
			})
			.run();
		addEntry("opening", 100_00);
		addEntry("charge", -250_50, { accountId: "visa", date: "2026-02-10" });

		const { rows, filename } = await exportReport({
			report: "net_worth",
			period: QUARTER,
		});

		expect(rows).toEqual([
			[
				"Month",
				"Assets",
				"Liabilities",
				"Net Worth",
				"Assets: Cash",
				"Liabilities: Credit Cards",
			],
			["2026-01", "100.00", "0.00", "100.00", "100.00", "0.00"],
			["2026-02", "100.00", "250.50", "-150.50", "100.00", "250.50"],
			["Today", "100.00", "250.50", "-150.50", "100.00", "250.50"],
		]);
		expect(filename).toBe("net-worth-2026-01-01-to-2026-03-31.csv");
	});
});

describe("an empty report", () => {
	it.each([
		["spending_breakdown", "Section,Category Group,Category,Share,Amount"],
		["spending_trends", "Section,Category Group,Category,2026-01,Total"],
		["income_expense", "Section,Category Group,Name,2026-01,Total,Average"],
		[
			"net_worth",
			"Month,Assets,Liabilities,Net Worth\r\n2026-01,0.00,0.00,0.00",
		],
	] as const)(
		"exports the headers of an empty %s report",
		async (report, body) => {
			db.insert(schema.budget)
				.values({ id: "budget", name: "Budget", createdBy: "user" })
				.run();

			expect((await exportReport({ report })).body).toBe(body);
		},
	);
});

describe("Hide Amounts", () => {
	it("refuses with the exports-disabled error", async () => {
		addBudget();
		new UserSettingsService(db).setHideAmounts("user", true);

		await expect(exportReport({})).rejects.toMatchObject({
			status: 403,
			message: EXPORTS_DISABLED_MESSAGE,
		});
	});
});

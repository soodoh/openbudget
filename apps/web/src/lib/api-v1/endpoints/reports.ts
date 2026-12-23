import { z } from "zod";
import {
	exceedsReportRangeCap,
	isValidMonth,
	MAX_REPORT_MONTHS,
} from "@/lib/contracts/common";
import { monthsReportPeriod } from "@/lib/contracts/report-period";
import { ReportService } from "@/lib/services/report-service";
import { apiV1Component } from "../components";
import { dataEnvelope, defineBudgetEndpoint } from "../endpoint";
import { budgetCurrency, currencyFields } from "../schemas";

const monthRangeQuery = z
	.object({
		start_month: z
			.string()
			.refine(isValidMonth, "expected YYYY-MM")
			.describe("First month of the report, as `YYYY-MM`"),
		end_month: z
			.string()
			.refine(isValidMonth, "expected YYYY-MM")
			.describe(
				`Last month of the report, as \`YYYY-MM\`. Not before \`start_month\`. The range from \`start_month\` to \`end_month\`, counting both, may cover at most ${MAX_REPORT_MONTHS} months.`,
			),
	})
	.refine((query) => query.start_month <= query.end_month, {
		path: ["end_month"],
		message: "must not be before start_month",
	})
	.refine(
		(query) =>
			!isValidMonth(query.start_month) ||
			!isValidMonth(query.end_month) ||
			query.start_month > query.end_month ||
			!exceedsReportRangeCap(query.start_month, query.end_month),
		{
			path: ["end_month"],
			message: `range must cover at most ${MAX_REPORT_MONTHS} months, counting start_month and end_month`,
		},
	);

const minorUnits = (description: string) => z.int().describe(description);

const reportFields = {
	...currencyFields,
	start_month: z.string().describe("First month covered, as `YYYY-MM`"),
	end_month: z.string().describe("Last month covered, as `YYYY-MM`"),
};

export const apiV1SpendingReportSchema = apiV1Component(
	"SpendingReport",
	z
		.object({
			...reportFields,
			total: minorUnits("Net spending across all categories, in minor units"),
			items: z.array(
				z.object({
					category_id: z
						.string()
						.nullable()
						.describe("`null` for uncategorized spending"),
					category_name: z.string().nullable(),
					amount: minorUnits(
						"Net spending in this category, in minor units. Always positive.",
					),
				}),
			),
		})
		.describe(
			"Spending by category over a month range, largest first. Amounts are integers in minor units of `currency`.",
		),
);

export const apiV1IncomeExpenseReportSchema = apiV1Component(
	"IncomeExpenseReport",
	z
		.object({
			...reportFields,
			rows: z.array(
				z.object({
					month: z.string().describe("`YYYY-MM`"),
					income: minorUnits(
						"Income in the month, in minor units: uncategorized inflows, plus income-group categories in a Budget in Forecast Mode",
					),
					expenses: minorUnits("Net expenses in the month, in minor units"),
					net: minorUnits("`income` minus `expenses`, in minor units"),
				}),
			),
		})
		.describe(
			"Income and expenses for each month of a range. Amounts are integers in minor units of `currency`.",
		),
);

export const apiV1NetWorthReportSchema = apiV1Component(
	"NetWorthReport",
	z
		.object({
			...reportFields,
			points: z.array(
				z.object({
					month: z.string().describe("`YYYY-MM`"),
					assets: minorUnits("Sum of positive account balances at month end"),
					liabilities: minorUnits(
						"Sum of negative account balances at month end, as a positive amount",
					),
					net_worth: minorUnits("`assets` minus `liabilities`"),
				}),
			),
		})
		.describe(
			"Net worth at the end of each month of a range. Amounts are integers in minor units of `currency`.",
		),
);

export const duePostingsDescription =
	"Scheduled Transactions and loan interest that are due are posted by the server's scheduled tick or when the Budget is opened in the app, not by this request.";

const reportDescription = `Gives the same totals as the in-app report over the same dates with no filters. ${duePostingsDescription}`;

export const getSpendingReport = defineBudgetEndpoint(
	{
		method: "GET",
		path: "/budgets/{budgetId}/reports/spending",
		operationId: "getSpendingReport",
		summary: "Spending by category",
		description: `Net spending per category over a month range. ${reportDescription}`,
		tag: "Reports",
		access: "read",
		query: monthRangeQuery,
		response: dataEnvelope(apiV1SpendingReportSchema),
	},
	({ db, budget, query }) => {
		const report = new ReportService(db).getSpendingBreakdown(
			budget.id,
			monthsReportPeriod(query.start_month, query.end_month),
		);
		return {
			data: {
				...budgetCurrency(db, budget.id),
				start_month: query.start_month,
				end_month: query.end_month,
				total: report.total,
				items: report.items.map((item) => ({
					category_id: item.categoryId,
					category_name: item.categoryName,
					amount: item.amount,
				})),
			},
		};
	},
);

export const getIncomeExpenseReport = defineBudgetEndpoint(
	{
		method: "GET",
		path: "/budgets/{budgetId}/reports/income-expense",
		operationId: "getIncomeExpenseReport",
		summary: "Income versus expenses",
		description: `Income, expenses and their difference for each month of a range. ${reportDescription}`,
		tag: "Reports",
		access: "read",
		query: monthRangeQuery,
		response: dataEnvelope(apiV1IncomeExpenseReportSchema),
	},
	({ db, budget, query }) => {
		const report = new ReportService(db).getIncomeExpense(
			budget.id,
			monthsReportPeriod(query.start_month, query.end_month),
		);
		return {
			data: {
				...budgetCurrency(db, budget.id),
				start_month: query.start_month,
				end_month: query.end_month,
				rows: report.rows.map((row) => ({
					month: row.month,
					income: row.income,
					expenses: row.expenses,
					net: row.net,
				})),
			},
		};
	},
);

export const getNetWorthReport = defineBudgetEndpoint(
	{
		method: "GET",
		path: "/budgets/{budgetId}/reports/net-worth",
		operationId: "getNetWorthReport",
		summary: "Net worth over time",
		description: `Assets, liabilities and net worth at the end of each month of a range. Balances follow the same rules as the in-app report with no filters. Every month has a month-end point, including the current one, for which the in-app report shows today's live balances instead. ${duePostingsDescription}`,
		tag: "Reports",
		access: "read",
		query: monthRangeQuery,
		response: dataEnvelope(apiV1NetWorthReportSchema),
	},
	async ({ db, budget, query }) => {
		const report = await new ReportService(db).getMonthEndNetWorth(
			budget.id,
			query.start_month,
			query.end_month,
		);
		return {
			data: {
				...budgetCurrency(db, budget.id),
				start_month: query.start_month,
				end_month: query.end_month,
				points: report.points.map((point) => ({
					month: point.month,
					assets: point.assets,
					liabilities: point.liabilities,
					net_worth: point.netWorth,
				})),
			},
		};
	},
);

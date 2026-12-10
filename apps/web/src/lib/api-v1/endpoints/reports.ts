import { z } from "zod";
import { isValidMonth } from "@/lib/contracts/common";
import { getMinorUnitExponent } from "@/lib/currency";
import { BudgetService } from "@/lib/services/budget-service";
import {
	ReportService,
	ReportServiceError,
} from "@/lib/services/report-service";
import { apiV1Component } from "../components";
import { ApiV1Error, dataEnvelope, defineBudgetEndpoint } from "../endpoint";
import { currencyFields } from "../schemas";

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
				"Last month of the report, as `YYYY-MM`. Not before `start_month`.",
			),
	})
	.refine((query) => query.start_month <= query.end_month, {
		path: ["end_month"],
		message: "must not be before start_month",
	});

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

/** The Budget's currency labels, which every report carries beside its amounts. */
function currencyOf(
	db: ConstructorParameters<typeof BudgetService>[0],
	budgetId: string,
) {
	const row = new BudgetService(db).getById(budgetId);
	if (!row) throw new ApiV1Error(404, "not_found", "Budget not found");
	return {
		currency: row.currency,
		minor_unit_exponent: getMinorUnitExponent(row.currency),
	};
}

/**
 * Safety net behind the query schema: maps a range problem the service still
 * finds to `400 invalid_request`, since the service's message uses internal names.
 */
function rangeErrorsAs400<T>(report: () => T): T {
	try {
		return report();
	} catch (error) {
		if (error instanceof ReportServiceError) {
			throw new ApiV1Error(400, "invalid_request", `query: ${error.message}`);
		}
		throw error;
	}
}

const reportDescription =
	"Takes the same month range as the in-app report and gives the same totals.";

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
		const report = rangeErrorsAs400(() =>
			new ReportService(db).getSpendingBreakdown(
				budget.id,
				query.start_month,
				query.end_month,
			),
		);
		return {
			data: {
				...currencyOf(db, budget.id),
				start_month: report.startMonth,
				end_month: report.endMonth,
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
		const report = rangeErrorsAs400(() =>
			new ReportService(db).getIncomeExpense(
				budget.id,
				query.start_month,
				query.end_month,
			),
		);
		return {
			data: {
				...currencyOf(db, budget.id),
				start_month: report.startMonth,
				end_month: report.endMonth,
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
		description: `Assets, liabilities and net worth at the end of each month of a range. ${reportDescription}`,
		tag: "Reports",
		access: "read",
		query: monthRangeQuery,
		response: dataEnvelope(apiV1NetWorthReportSchema),
	},
	({ db, budget, query }) => {
		const report = rangeErrorsAs400(() =>
			new ReportService(db).getNetWorth(
				budget.id,
				query.start_month,
				query.end_month,
			),
		);
		return {
			data: {
				...currencyOf(db, budget.id),
				start_month: report.startMonth,
				end_month: report.endMonth,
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

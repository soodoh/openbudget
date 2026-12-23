import { z } from "zod";
import {
	CASH_FLOW_GROUPINGS,
	type CashFlowLink,
	type CashFlowNode,
	DEFAULT_CASH_FLOW_GROUPING,
} from "@/lib/contracts/cash-flow";
import {
	DASHBOARD_ACCOUNT_FAMILIES,
	exceedsReportRangeCap,
	FLEX_BUCKETS,
	isValidDay,
	MAX_REPORT_MONTHS,
	monthFromDay,
} from "@/lib/contracts/common";
import {
	REPORT_TAG_MATCH_MODES,
	type ReportFilterField,
	type ReportFilters,
	reportFiltersInput,
} from "@/lib/contracts/report-filters";
import {
	REPORT_DATE_PRESETS,
	type ReportPeriod,
} from "@/lib/contracts/report-period";
import { ReportService } from "@/lib/services/report-service";
import { apiV1Component } from "../components";
import { dataEnvelope, defineBudgetEndpoint } from "../endpoint";
import { budgetCurrency, currencyFields, minorAmount } from "../schemas";
import { duePostingsDescription } from "./reports";

const ids = z.array(z.string()).optional();
/** `null` stands for the lines that have no such record. */
const idsOrNone = z.array(z.string().nullable()).optional();

const filterValues = z.strictObject({
	account_families: z.array(z.enum(DASHBOARD_ACCOUNT_FAMILIES)).optional(),
	account_ids: ids,
	category_group_ids: ids,
	category_ids: idsOrNone,
	flex_buckets: z.array(z.enum(FLEX_BUCKETS)).optional(),
	payee_ids: idsOrNone,
	tag_ids: ids,
	attributed_user_ids: idsOrNone,
	goal_ids: ids,
});

/** One side of the filters under the names the report service takes. */
function reportFilterValues(values: z.output<typeof filterValues> = {}) {
	return {
		accountFamilies: values.account_families,
		accountIds: values.account_ids,
		categoryGroupIds: values.category_group_ids,
		categoryIds: values.category_ids,
		flexBuckets: values.flex_buckets,
		payeeIds: values.payee_ids,
		tagIds: values.tag_ids,
		attributedUserIds: values.attributed_user_ids,
		goalIds: values.goal_ids,
	} satisfies Record<ReportFilterField, unknown>;
}

const filtersObject = z
	.strictObject({
		include: filterValues.optional(),
		exclude: filterValues.optional(),
		tag_match: z.enum(REPORT_TAG_MATCH_MODES).optional(),
		include_spend_from_goal: z.boolean().optional(),
	})
	.transform(
		(filters): ReportFilters =>
			reportFiltersInput.parse({
				include: reportFilterValues(filters.include),
				exclude: reportFilterValues(filters.exclude),
				tagMatch: filters.tag_match,
				includeSpendFromGoal: filters.include_spend_from_goal,
			}),
	);

const filtersParam = z
	.string()
	.transform((json, context): unknown => {
		try {
			return JSON.parse(json);
		} catch {
			context.addIssue({ code: "custom", message: "invalid JSON" });
			return z.NEVER;
		}
	})
	.pipe(filtersObject);

const day = z.string().refine(isValidDay, "expected YYYY-MM-DD");

const cashFlowQuery = z
	.object({
		preset: z
			.enum(REPORT_DATE_PRESETS)
			.optional()
			.describe(
				"A period that moves with today in the Budget's timezone. Send either this, or `start_date` and `end_date`.",
			),
		start_date: day
			.optional()
			.describe("First day of the report, as `YYYY-MM-DD`"),
		end_date: day
			.optional()
			.describe(
				`Last day of the report, as \`YYYY-MM-DD\`. Not before \`start_date\`. The range may touch at most ${MAX_REPORT_MONTHS} months, counting partial ones.`,
			),
		grouping: z
			.enum(CASH_FLOW_GROUPINGS)
			.default(DEFAULT_CASH_FLOW_GROUPING)
			.describe(
				"What the outflow side shows a band for. `flex_bucket` needs a Budget in Forecast Mode.",
			),
		filters: filtersParam
			.optional()
			.describe(
				[
					"The in-app report's filters, as a URL-encoded JSON object with the optional keys `include`, `exclude`, `tag_match` (`any`, the default, or `all`) and `include_spend_from_goal`.",
					`\`include\` and \`exclude\` each take lists named \`account_families\` (${DASHBOARD_ACCOUNT_FAMILIES.join(", ")}), \`account_ids\`, \`category_group_ids\`, \`category_ids\`, \`flex_buckets\` (${FLEX_BUCKETS.join(", ")}), \`payee_ids\`, \`tag_ids\`, \`attributed_user_ids\` and \`goal_ids\`.`,
					"In `category_ids`, `payee_ids` and `attributed_user_ids`, `null` means Uncategorized, No Payee and Shared.",
					"An ID that isn't in the Budget answers 404. `flex_buckets`, `goal_ids` and `include_spend_from_goal` need a Budget in Forecast Mode.",
				].join(" "),
			),
	})
	.superRefine(({ preset, start_date, end_date }, context) => {
		const refuse = (path: string, message: string) =>
			context.addIssue({ code: "custom", path: [path], message });
		if (preset !== undefined) {
			if (start_date !== undefined || end_date !== undefined) {
				refuse("preset", "send preset, or start_date and end_date, not both");
			}
		} else if (start_date === undefined || end_date === undefined) {
			refuse(
				start_date === undefined ? "start_date" : "end_date",
				"send preset, or both start_date and end_date",
			);
		} else if (isValidDay(start_date) && isValidDay(end_date)) {
			if (start_date > end_date) {
				refuse("end_date", "must not be before start_date");
			} else if (
				exceedsReportRangeCap(monthFromDay(start_date), monthFromDay(end_date))
			) {
				refuse(
					"end_date",
					`range must cover at most ${MAX_REPORT_MONTHS} months, counting partial months`,
				);
			}
		}
	});

const transactionCount = z
	.int()
	.describe(
		"Effective ledger lines, so a split transaction counts each of its lines",
	);

const cashFlowNodeSchema = apiV1Component(
	"CashFlowNode",
	z.object({
		id: z.string().describe("What links name this node by"),
		kind: z.enum([
			"income",
			"deficit",
			"pool",
			"group",
			"category",
			"bucket",
			"savings",
		]),
		label: z.string(),
		sublabel: z.string().nullable(),
		column: z.int().describe("From the left, starting at 0"),
		group_id: z
			.string()
			.nullable()
			.describe("The Category Group it is or belongs to"),
		amount: minorAmount("Always positive"),
		percent_of_flow: z
			.number()
			.describe("Its share of `total_flow`, from 0 to 100"),
		transaction_count: transactionCount,
	}),
);

const cashFlowLinkSchema = apiV1Component(
	"CashFlowLink",
	z.object({
		id: z.string(),
		source_id: z.string(),
		target_id: z.string(),
		label: z.string(),
		amount: minorAmount("Always positive"),
		transaction_count: transactionCount,
	}),
);

export const apiV1CashFlowReportSchema = apiV1Component(
	"CashFlowReport",
	z
		.object({
			...currencyFields,
			start_date: z.string().describe("First day covered, as `YYYY-MM-DD`"),
			end_date: z.string().describe("Last day covered, as `YYYY-MM-DD`"),
			total_income: minorAmount("Income"),
			total_expenses: minorAmount("Net expenses"),
			deficit: minorAmount("How far expenses exceed income, or 0"),
			surplus: minorAmount("How far income exceeds expenses, or 0"),
			total_flow: minorAmount(
				"`total_income` + `deficit`, which equals `total_expenses` + `surplus`",
			),
			savings_rate: z
				.number()
				.nullable()
				.describe(
					"Income less expenses, over income: negative in a deficit, and `null` without income",
				),
			spend_from_goal_hidden: z
				.boolean()
				.describe(
					"The report is empty only because Spend from Goal is left out",
				),
			nodes: z
				.array(cashFlowNodeSchema)
				.describe("By column, then in display order. Empty if nothing flowed."),
			links: z.array(cashFlowLinkSchema),
			groups: z
				.array(
					z.object({
						group: cashFlowNodeSchema,
						categories: z.array(cashFlowNodeSchema),
						links: z.array(cashFlowLinkSchema),
					}),
				)
				.describe(
					"Each expense Category Group with net spending apart, with its Categories, largest first",
				),
			positive_inflow_categories: z
				.array(
					z.object({
						category_id: z.string(),
						category_name: z.string(),
						group_name: z.string(),
						amount: minorAmount("Refunds less spending"),
						transaction_count: transactionCount,
					}),
				)
				.describe(
					"Expense Categories refunded more than they spent. They are in no node or total.",
				),
			excluded_counts: z
				.object({
					transfers: z.int(),
					credit_card_payments: z.int(),
					pending: z.int(),
					hidden: z.int(),
					spend_from_goal: z.int(),
					spend_from_goal_amount: minorAmount("What those purchases come to"),
				})
				.describe("What the period left out, by reason"),
		})
		.describe(
			"Where money came from and went over a period. Amounts are integers in minor units of `currency`.",
		),
);

function toApiNode(node: CashFlowNode) {
	return {
		id: node.id,
		kind: node.kind,
		label: node.label,
		sublabel: node.sublabel ?? null,
		column: node.column,
		group_id: node.groupId ?? null,
		amount: node.amount,
		percent_of_flow: node.percentOfFlow,
		transaction_count: node.transactionCount,
	};
}

function toApiLink(link: CashFlowLink) {
	return {
		id: link.id,
		source_id: link.sourceId,
		target_id: link.targetId,
		label: link.label,
		amount: link.amount,
		transaction_count: link.transactionCount,
	};
}

export const getCashFlowReport = defineBudgetEndpoint(
	{
		method: "GET",
		path: "/budgets/{budgetId}/reports/cash-flow",
		operationId: "getCashFlowReport",
		summary: "Cash flow",
		description: `Income, expenses and what balances them, as flows through a Cash Pool. Gives the same flows and totals as the in-app Cash Flow report for the same period, grouping and filters. ${duePostingsDescription}`,
		tag: "Reports",
		access: "read",
		query: cashFlowQuery,
		response: dataEnvelope(apiV1CashFlowReportSchema),
		errors: {
			422: "`grouping` or `filters` asks for something only a Budget in Forecast Mode has",
		},
	},
	({ db, budget, query }) => {
		const period: ReportPeriod =
			query.preset === undefined
				? {
						kind: "fixed",
						startDate: query.start_date ?? "",
						endDate: query.end_date ?? "",
					}
				: { kind: "relative", preset: query.preset };
		const report = new ReportService(db).getCashFlow(
			budget.id,
			period,
			query.filters,
			query.grouping,
		);
		const excluded = report.excludedCounts;
		return {
			data: {
				...budgetCurrency(db, budget.id),
				start_date: report.startDate,
				end_date: report.endDate,
				total_income: report.totalIncome,
				total_expenses: report.totalExpenses,
				deficit: report.deficit,
				surplus: report.surplus,
				total_flow: report.totalFlow,
				savings_rate: report.savingsRate,
				spend_from_goal_hidden: report.spendFromGoalHidden ?? false,
				nodes: report.nodes.map(toApiNode),
				links: report.links.map(toApiLink),
				groups: report.groups.map(({ group, categories, links }) => ({
					group: toApiNode(group),
					categories: categories.map(toApiNode),
					links: links.map(toApiLink),
				})),
				positive_inflow_categories: report.positiveInflowCategories.map(
					(category) => ({
						category_id: category.categoryId,
						category_name: category.categoryName,
						group_name: category.groupName,
						amount: category.amount,
						transaction_count: category.transactionCount,
					}),
				),
				excluded_counts: {
					transfers: excluded.transfers,
					credit_card_payments: excluded.creditCardPayments,
					pending: excluded.pending,
					hidden: excluded.hidden,
					spend_from_goal: excluded.spendFromGoal,
					spend_from_goal_amount: excluded.spendFromGoalAmount,
				},
			},
		};
	},
);

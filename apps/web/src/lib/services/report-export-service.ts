import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "@/db/schema";
import { budget } from "@/db/schema";
import type {
	CashFlowGrouping,
	CashFlowNode,
	CashFlowReport,
} from "@/lib/contracts/cash-flow";
import {
	DASHBOARD_ACCOUNT_FAMILY_LABELS,
	type Minor,
} from "@/lib/contracts/common";
import type {
	IncomeExpenseAmounts,
	IncomeExpenseReport,
	NetWorthReport,
	SpendingBreakdownReport,
	SpendingTrendsReport,
} from "@/lib/contracts/planning";
import {
	averagedMonthCount,
	reportAverage,
} from "@/lib/contracts/report-average";
import type {
	ReportExportFormat,
	ReportExportOptions,
} from "@/lib/contracts/report-export";
import type { ReportFilters } from "@/lib/contracts/report-filters";
import type { ReportGroupingMode } from "@/lib/contracts/report-grouping";
import type { ReportPeriod } from "@/lib/contracts/report-period";
import {
	cashFlowBreakdownNodes,
	formatReportPercent,
	incomeRowName,
	netWorthFamilies,
	netWorthFamilyAmount,
} from "@/lib/contracts/report-presentation";
import type { ReportType } from "@/lib/contracts/report-types";
import {
	type CellDelimiter,
	ExportService,
	ExportServiceError,
	formatCsvNumericCell,
	formatMinorUnitsForCsv,
	formatTextCell,
} from "./export-service";
import { loadBudgetLedgerContext } from "./ledger-line-items";
import { ReportService } from "./report-service";

type Db = BunSQLiteDatabase<typeof schema>;

export interface ReportExportRequest extends ReportExportOptions {
	period: ReportPeriod;
	filters: ReportFilters;
	grouping: ReportGroupingMode;
}

export interface ReportExportFile {
	filename: string;
	contentType: string;
	body: string;
}

/** A name, escaped as text, or a figure, written as it is. */
type Cell = { text: string } | { figure: string };
type Table = Cell[][];

const text = (value: string): Cell => ({ text: value });
const header = (...columns: string[]) => columns.map(text);
const BLANK = text("");

const FORMATS: Record<
	ReportExportFormat,
	{ delimiter: CellDelimiter; contentType: string }
> = {
	csv: { delimiter: ",", contentType: "text/csv; charset=utf-8" },
	tsv: {
		delimiter: "\t",
		contentType: "text/tab-separated-values; charset=utf-8",
	},
};

const FILE_PREFIXES: Record<ReportType, string> = {
	cash_flow: "cash-flow",
	spending_breakdown: "spending-breakdown",
	spending_trends: "spending-trends",
	income_expense: "income-vs-expense",
	net_worth: "net-worth",
};

/**
 * Downloads of the Reports page. Each one lays out the same `ReportService`
 * result the screen shows, so their figures can't differ. Every Budget Role may
 * export; Hide Amounts refuses it.
 */
export class ReportExportService {
	private readonly db: Db;
	private readonly reports: ReportService;
	private readonly exports: ExportService;

	constructor(db: Db, reports: ReportService = new ReportService(db)) {
		this.db = db;
		this.reports = reports;
		this.exports = new ExportService(db);
	}

	/** For callers to refuse an export before reading what was asked for. */
	requireExportsEnabled(userId: string): void {
		this.exports.requireExportsEnabled(userId);
	}

	async export(
		budgetId: string,
		userId: string,
		request: ReportExportRequest,
	): Promise<ReportExportFile> {
		this.requireExportsEnabled(userId);
		const row = this.db
			.select({ currency: budget.currency })
			.from(budget)
			.where(eq(budget.id, budgetId))
			.get();
		if (!row) throw new ExportServiceError(404, "Budget not found");
		const amount = (minor: Minor): Cell => ({
			figure: formatMinorUnitsForCsv(minor, row.currency),
		});

		const { report, table } = await this.layOut(budgetId, request, amount);
		const { delimiter, contentType } = FORMATS[request.format];
		const body = table
			.map((cells) =>
				cells
					.map((cell) =>
						"text" in cell
							? formatTextCell(cell.text, delimiter)
							: formatCsvNumericCell(cell.figure),
					)
					.join(delimiter),
			)
			.join("\r\n");
		return {
			filename: `${FILE_PREFIXES[request.report]}-${report.startDate}-to-${report.endDate}.${request.format}`,
			contentType,
			body,
		};
	}

	/** The asked-for report and its rows under their header. */
	private async layOut(
		budgetId: string,
		{
			report: type,
			period,
			filters,
			grouping,
			includeCurrentMonth,
			cashFlowGrouping,
		}: ReportExportRequest,
		amount: (minor: Minor) => Cell,
	) {
		switch (type) {
			case "cash_flow": {
				const report = this.reports.getCashFlow(
					budgetId,
					period,
					filters,
					cashFlowGrouping,
				);
				return {
					report,
					table: cashFlowTable(report, cashFlowGrouping, amount),
				};
			}
			case "spending_breakdown": {
				const report = this.reports.getSpendingBreakdown(
					budgetId,
					period,
					filters,
				);
				const { categoryById } = loadBudgetLedgerContext(this.db, budgetId);
				const groupName = (categoryId: string | null) =>
					categoryId === null
						? ""
						: (categoryById.get(categoryId)?.groupName ?? "");
				return {
					report,
					table: spendingBreakdownTable(report, groupName, amount),
				};
			}
			case "spending_trends": {
				const report = this.reports.getSpendingTrends(
					budgetId,
					period,
					filters,
				);
				return { report, table: spendingTrendsTable(report, amount) };
			}
			case "income_expense": {
				const report = this.reports.getIncomeExpense(
					budgetId,
					period,
					filters,
					grouping,
				);
				return {
					report,
					table: incomeExpenseTable(report, includeCurrentMonth, amount),
				};
			}
			case "net_worth": {
				const report = await this.reports.getNetWorth(
					budgetId,
					period,
					filters,
				);
				return { report, table: netWorthTable(report, amount) };
			}
		}
	}
}

function spendingBreakdownTable(
	{ total, items, positiveInflowCategories }: SpendingBreakdownReport,
	groupName: (categoryId: string | null) => string,
	amount: (minor: Minor) => Cell,
): Table {
	const share = (part: number): Cell => ({
		figure: formatReportPercent(part / total),
	});
	const spending = items.map((item) => [
		text("Spending"),
		text(groupName(item.categoryId)),
		text(item.categoryName ?? "Uncategorized"),
		share(item.amount),
		amount(item.amount),
	]);
	if (items.length > 0) {
		spending.push([
			text("Total Spending"),
			BLANK,
			BLANK,
			share(total),
			amount(total),
		]);
	}
	return [
		header("Section", "Category Group", "Category", "Share", "Amount"),
		...spending,
		...positiveInflowCategories.map((inflow) => [
			text("Positive Inflow Categories"),
			text(inflow.groupName),
			text(inflow.categoryName),
			BLANK,
			amount(inflow.amount),
		]),
	];
}

const sum = (amounts: Minor[]) =>
	amounts.reduce((total, value) => total + value, 0);

function spendingTrendsTable(
	{ months, groups }: SpendingTrendsReport,
	amount: (minor: Minor) => Cell,
): Table {
	const line = (
		section: string,
		group: string,
		category: string,
		amounts: Minor[],
	) => [
		text(section),
		text(group),
		text(category),
		...amounts.map(amount),
		amount(sum(amounts)),
	];
	const rows = groups.flatMap((group) => {
		const name = group.name ?? "Uncategorized";
		return [
			line("Category Group", name, "", group.amounts),
			...group.categories.map((category) =>
				line(
					"Category",
					name,
					category.name ?? "Uncategorized",
					category.amounts,
				),
			),
		];
	});
	if (groups.length > 0) {
		rows.push(
			line(
				"Total",
				"",
				"",
				months.map((_, index) =>
					sum(groups.map((group) => group.amounts[index] ?? 0)),
				),
			),
		);
	}
	return [
		header("Section", "Category Group", "Category", ...months, "Total"),
		...rows,
	];
}

/** The whole matrix: a collapsed Category Group still lists its Categories. */
function incomeExpenseTable(
	report: IncomeExpenseReport,
	includeCurrentMonth: boolean,
	amount: (minor: Minor) => Cell,
): Table {
	const {
		rows,
		total,
		incomeRows,
		expenseGroups,
		uncategorizedExpenses: uncategorized,
	} = report;
	const averagedMonths = averagedMonthCount(report, includeCurrentMonth);
	const line = (
		section: string,
		group: string,
		name: string,
		{ amounts, total }: IncomeExpenseAmounts,
	) => [
		text(section),
		text(group),
		text(name),
		...amounts.map(amount),
		amount(total),
		amount(reportAverage(amounts, averagedMonths)),
	];
	const totalLine = (section: string, key: "income" | "expenses" | "net") =>
		line(section, "", "", {
			amounts: rows.map((row) => row[key]),
			total: total[key],
		});
	const columns = header(
		"Section",
		"Category Group",
		"Name",
		...rows.map(({ month }) => month),
		"Total",
		"Average",
	);
	if (!incomeRows.length && !expenseGroups.length && !uncategorized) {
		return [columns];
	}
	return [
		columns,
		...incomeRows.map((row) => line("Income", "", incomeRowName(row), row)),
		totalLine("Total Income", "income"),
		...expenseGroups.flatMap((group) => [
			line("Expenses", group.groupName, "", group),
			...group.categories.map((category) =>
				line("Expenses", group.groupName, category.categoryName, category),
			),
		]),
		...(uncategorized
			? [line("Expenses", "", "Uncategorized", uncategorized)]
			: []),
		totalLine("Total Expenses", "expenses"),
		totalLine("Net", "net"),
	];
}

/**
 * Where the money came from, then where it went. In the groupings with two
 * steps, each Flex Bucket or Category Group is followed by what it is made of.
 */
function cashFlowTable(
	report: CashFlowReport,
	grouping: CashFlowGrouping,
	amount: (minor: Minor) => Cell,
): Table {
	const { nodes, links, totalFlow, totalIncome, totalExpenses } = report;
	const hasBuckets = grouping === "flex_bucket";
	const line = (
		section: string,
		{ bucket = "", group = "", name = "" }: CashFlowPlace,
		flow: Pick<CashFlowNode, "amount" | "transactionCount">,
		share: Cell = { figure: formatReportPercent(flow.amount / totalFlow) },
	) => [
		text(section),
		...(hasBuckets ? [text(bucket)] : []),
		text(group),
		text(name),
		{ figure: String(flow.transactionCount) },
		share,
		amount(flow.amount),
	];
	const totalLine = (section: string, total: Minor, parts: CashFlowNode[]) =>
		line(
			section,
			{},
			{
				amount: total,
				transactionCount: sum(
					parts.map(({ transactionCount }) => transactionCount),
				),
			},
		);
	/** The Deficit or Net Savings, whichever there is. */
	const balance = (kind: "deficit" | "savings") =>
		nodes
			.filter((node) => node.kind === kind)
			.map((node) => line(node.label, {}, node));

	const placeById = new Map(
		nodes.map((node) => [node.id, cashFlowPlace(node)]),
	);
	const income = nodes.filter(({ kind }) => kind === "income");
	const uses = cashFlowBreakdownNodes(report).filter(
		({ kind }) => kind !== "deficit" && kind !== "savings",
	);
	const flows = [
		...income.map((node) => line("Income", cashFlowPlace(node), node)),
		totalLine("Total Income", totalIncome, income),
		...balance("deficit"),
		...uses.flatMap((use) => [
			line("Expenses", cashFlowPlace(use), use),
			...links
				.filter(({ sourceId }) => sourceId === use.id)
				.map((link) =>
					line(
						"Expenses",
						{ ...cashFlowPlace(use), ...placeById.get(link.targetId) },
						link,
					),
				),
		]),
		totalLine("Total Expenses", totalExpenses, uses),
		...balance("savings"),
	];
	return [
		header(
			"Section",
			...(hasBuckets ? ["Flex Bucket"] : []),
			"Category Group",
			"Name",
			"Transactions",
			"Share",
			"Amount",
		),
		...(totalFlow === 0 ? [] : flows),
		...report.positiveInflowCategories.map((inflow) =>
			line(
				"Positive Inflow Categories",
				{ group: inflow.groupName, name: inflow.categoryName },
				inflow,
				BLANK,
			),
		),
	];
}

/** The columns that say what a Cash Flow row is. */
interface CashFlowPlace {
	bucket?: string;
	group?: string;
	name?: string;
}

function cashFlowPlace({
	kind,
	label,
	sublabel,
	groupId,
}: CashFlowNode): CashFlowPlace {
	if (kind === "bucket") return { bucket: label };
	if (kind === "group") return { group: label };
	// Other Income's sublabel is no Category Group.
	return { name: label, ...(groupId && { group: sublabel }) };
}

function netWorthTable(
	{ points }: NetWorthReport,
	amount: (minor: Minor) => Cell,
): Table {
	const families = (["assets", "liabilities"] as const).flatMap((side) =>
		netWorthFamilies(points, side).map((family) => ({ side, family })),
	);
	const sideLabels = { assets: "Assets", liabilities: "Liabilities" };
	return [
		header(
			"Month",
			"Assets",
			"Liabilities",
			"Net Worth",
			...families.map(
				({ side, family }) =>
					`${sideLabels[side]}: ${DASHBOARD_ACCOUNT_FAMILY_LABELS[family]}`,
			),
		),
		...points.map((point) => [
			text(point.isToday ? "Today" : point.month),
			amount(point.assets),
			amount(point.liabilities),
			amount(point.netWorth),
			...families.map(({ side, family }) =>
				amount(netWorthFamilyAmount(point, family, side)),
			),
		]),
	];
}

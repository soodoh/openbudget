import { and, asc, eq } from "drizzle-orm";
import { categoryGroup } from "@/db/schema";
import { monthFromDay, monthRange } from "@/lib/contracts/common";
import type {
	SpendingTrendsGroup,
	SpendingTrendsReport,
	SpendingTrendsSeries,
} from "@/lib/contracts/planning";
import type { ReportDateRange } from "@/lib/contracts/report-period";
import {
	type LedgerReadDb,
	loadBudgetLedgerContext,
	loadOnBudgetVisibleNormalLineItems,
} from "../ledger-line-items";
import { classifyReportLine } from "./classify-report-line";
import type { ReportFilter } from "./report-filter";

/**
 * Monthly net spending by Category Group and Category over an already-resolved
 * range, after the filters. A group or Category that nets to zero every month is
 * left out.
 */
export function computeSpendingTrends(
	db: LedgerReadDb,
	budgetId: string,
	{ startDate, endDate }: ReportDateRange,
	filter: ReportFilter,
): SpendingTrendsReport {
	const { mode, categories, categoryById } = loadBudgetLedgerContext(
		db,
		budgetId,
	);
	const months = monthRange(monthFromDay(startDate), monthFromDay(endDate));
	const monthIndex = new Map(months.map((month, index) => [month, index]));
	const noSpending = () => months.map(() => 0);

	const spending = new Map<string | null, number[]>();
	for (const line of loadOnBudgetVisibleNormalLineItems(
		db,
		budgetId,
		startDate,
		endDate,
	).filter(filter.matchesLine)) {
		if (classifyReportLine(line, mode, categoryById, filter) !== "expense") {
			continue;
		}
		const index = monthIndex.get(monthFromDay(line.date));
		if (index === undefined) continue;
		const amounts = spending.get(line.categoryId) ?? noSpending();
		amounts[index] = (amounts[index] ?? 0) - line.amount;
		spending.set(line.categoryId, amounts);
	}

	const seriesFor = (
		id: string | null,
		name: string | null,
		colorIndex: number | null,
	): SpendingTrendsSeries[] => {
		const amounts = spending.get(id);
		return amounts?.some((amount) => amount !== 0)
			? [{ id, name, colorIndex, amounts }]
			: [];
	};

	const groups: SpendingTrendsGroup[] = db
		.select({ id: categoryGroup.id, name: categoryGroup.name })
		.from(categoryGroup)
		.where(
			and(
				eq(categoryGroup.budgetId, budgetId),
				eq(categoryGroup.kind, "expense"),
			),
		)
		.orderBy(asc(categoryGroup.sortOrder), asc(categoryGroup.id))
		.all()
		.flatMap(({ id, name }, colorIndex) => {
			const members = categories
				.filter((category) => category.groupId === id)
				.flatMap((category, index) =>
					seriesFor(category.id, category.name, index),
				);
			if (members.length === 0) return [];
			const amounts = months.map((_, month) =>
				members.reduce((sum, member) => sum + (member.amounts[month] ?? 0), 0),
			);
			return [{ id, name, colorIndex, amounts, categories: members }];
		});
	for (const uncategorized of seriesFor(null, null, null)) {
		groups.push({ ...uncategorized, categories: [uncategorized] });
	}

	return { startDate, endDate, months, groups };
}

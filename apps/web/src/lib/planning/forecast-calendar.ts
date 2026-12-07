import type { Month } from "@/lib/contracts/common";
import {
	type ForecastCalendarCell,
	type ForecastCalendarRow,
	type ForecastMonthRow,
	type ForecastMonthSummary,
	type ForecastPlanTarget,
	type ForecastYearlyCalendar,
	forecastPlanTargetKey,
} from "@/lib/contracts/forecast";

export interface ForecastCalendarInput {
	year: number;
	currentMonth: Month;
	/** The month query's results for January through December, in order. */
	summaries: readonly ForecastMonthSummary[];
	/** Every planned row target of the layout, in display order. */
	rowOrder: readonly ForecastPlanTarget[];
}

/**
 * Pivots 12 month-query results into the Yearly Budget Calendar: one row per
 * planned row with a cell per month, plus each row's annual totals. Reads
 * only the month results, so every cell equals the month query.
 */
export function buildForecastCalendar(
	input: ForecastCalendarInput,
): ForecastYearlyCalendar {
	const { summaries, currentMonth } = input;
	const calendarMonths = summaries.map((s) => s.month);
	const keyed = (rows: readonly ForecastMonthRow[]) =>
		new Map(rows.map((row) => [forecastPlanTargetKey(row.target), row]));
	const visibleByMonth = summaries.map((s) => keyed(s.rows));
	const hiddenByMonth = summaries.map((s) => keyed(s.hiddenActiveCategories));

	const collect = (
		byMonth: readonly Map<string, ForecastMonthRow>[],
	): ForecastCalendarRow[] =>
		input.rowOrder.flatMap((target) => {
			const key = forecastPlanTargetKey(target);
			const monthRows = byMonth.map((rows) => rows.get(key));
			const first = monthRows.find((row) => row !== undefined);
			return first
				? [calendarRow(first, monthRows, calendarMonths, currentMonth)]
				: [];
		});

	return {
		year: input.year,
		layout: summaries[0].layout,
		currentMonth,
		months: summaries.map(({ month, uncategorized, totals }) => ({
			month,
			uncategorized,
			totals,
		})),
		rows: collect(visibleByMonth),
		hiddenActiveCategories: collect(hiddenByMonth),
	};
}

function calendarRow(
	first: ForecastMonthRow,
	monthRows: readonly (ForecastMonthRow | undefined)[],
	calendarMonths: readonly Month[],
	currentMonth: Month,
): ForecastCalendarRow {
	const months = monthRows.map((row, i): ForecastCalendarCell | null =>
		row
			? {
					month: calendarMonths[i],
					planned: row.planned,
					actual: row.actual,
					rolloverActive: row.rolloverActive,
					rolloverCarry: row.rolloverCarry,
					remaining: row.remaining,
					...(row.children && { children: row.children }),
				}
			: null,
	);
	let annualProjectedActual = 0;
	let annualFullYearPlanned = 0;
	for (const cell of months) {
		if (!cell) continue;
		annualFullYearPlanned += cell.planned;
		annualProjectedActual +=
			cell.month < currentMonth ? cell.actual : cell.planned;
	}
	return {
		target: first.target,
		name: first.name,
		groupId: first.groupId,
		groupName: first.groupName,
		groupKind: first.groupKind,
		flexBucket: first.flexBucket,
		months,
		annualProjectedActual,
		annualFullYearPlanned,
	};
}

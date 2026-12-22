import { hashKey, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type {
	IncomeExpenseReport,
	NetWorthReport,
	SpendingBreakdownReport,
	SpendingTrendsReport,
} from "@/lib/contracts/planning";
import { queryKeys } from "@/lib/contracts/query-keys";
import {
	type ReportDrillDown,
	type ReportDrillDownTargetInput,
	setReportDrillDownParams,
} from "@/lib/contracts/report-drill-down";
import {
	type ReportFilters,
	setReportFiltersParam,
} from "@/lib/contracts/report-filters";
import {
	type ReportGroupingMode,
	setReportGroupingParam,
} from "@/lib/contracts/report-grouping";
import {
	type ReportPeriod,
	reportPeriodParams,
} from "@/lib/contracts/report-period";

async function fetchReport<T>(
	url: string,
	fallbackMessage: string,
): Promise<T> {
	const res = await fetch(url);
	if (!res.ok) {
		let message = fallbackMessage;
		try {
			const data = (await res.json()) as { error?: string };
			if (typeof data.error === "string" && data.error.length > 0) {
				message = data.error;
			}
		} catch {
			// ignore non-JSON body
		}
		throw new Error(message);
	}
	return res.json() as Promise<T>;
}

function reportParams(period: ReportPeriod, filters: ReportFilters) {
	const params = reportPeriodParams(period);
	setReportFiltersParam(params, filters);
	return params;
}

export function useSpendingBreakdown(
	budgetId: string,
	period: ReportPeriod,
	filters: ReportFilters,
) {
	return useQuery({
		queryKey: queryKeys.spendingBreakdown(budgetId, period, filters),
		queryFn: () =>
			fetchReport<SpendingBreakdownReport>(
				`/api/budgets/${budgetId}/reports/spending-breakdown?${reportParams(period, filters)}`,
				"Failed to fetch spending breakdown report",
			),
		enabled: Boolean(budgetId),
	});
}

export function useSpendingTrends(
	budgetId: string,
	period: ReportPeriod,
	filters: ReportFilters,
) {
	return useQuery({
		queryKey: queryKeys.spendingTrends(budgetId, period, filters),
		queryFn: () =>
			fetchReport<SpendingTrendsReport>(
				`/api/budgets/${budgetId}/reports/spending-trends?${reportParams(period, filters)}`,
				"Failed to fetch spending trends report",
			),
		enabled: Boolean(budgetId),
	});
}

/** A new grouping keeps the previous rows until its own arrive. */
export function useIncomeExpense(
	budgetId: string,
	period: ReportPeriod,
	filters: ReportFilters,
	grouping: ReportGroupingMode,
) {
	const queryKey = queryKeys.incomeExpense(budgetId, period, filters, grouping);
	const reportKey = hashKey(queryKey.slice(0, -1));
	return useQuery({
		queryKey,
		queryFn: () => {
			const params = reportParams(period, filters);
			setReportGroupingParam(params, grouping);
			return fetchReport<IncomeExpenseReport>(
				`/api/budgets/${budgetId}/reports/income-expense?${params}`,
				"Failed to fetch income vs expense report",
			);
		},
		placeholderData: (previous, previousQuery) =>
			previousQuery &&
			hashKey(previousQuery.queryKey.slice(0, -1)) === reportKey
				? previous
				: undefined,
		enabled: Boolean(budgetId),
	});
}

export function useNetWorth(
	budgetId: string,
	period: ReportPeriod,
	filters: ReportFilters,
) {
	return useQuery({
		queryKey: queryKeys.netWorth(budgetId, period, filters),
		queryFn: () =>
			fetchReport<NetWorthReport>(
				`/api/budgets/${budgetId}/reports/net-worth?${reportParams(period, filters)}`,
				"Failed to fetch net worth report",
			),
		enabled: Boolean(budgetId),
	});
}

/**
 * The ledger lines behind one figure, a page at a time. A new search keeps the
 * figure's previous rows until its own arrive; a new figure doesn't.
 */
export function useReportDrillDown(
	budgetId: string,
	period: ReportPeriod,
	filters: ReportFilters,
	target: ReportDrillDownTargetInput,
	search: string,
) {
	const queryKey = queryKeys.reportDrillDown(
		budgetId,
		period,
		filters,
		target,
		search,
	);
	const figureKey = hashKey(queryKey.slice(0, -1));
	return useInfiniteQuery({
		queryKey,
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) => {
			const params = reportParams(period, filters);
			setReportDrillDownParams(params, { target, search, cursor: pageParam });
			return fetchReport<ReportDrillDown>(
				`/api/budgets/${budgetId}/reports/drill-down?${params}`,
				"Failed to fetch the transactions behind this figure",
			);
		},
		getNextPageParam: ({ nextCursor }) => nextCursor ?? undefined,
		placeholderData: (previous, previousQuery) =>
			previousQuery &&
			hashKey(previousQuery.queryKey.slice(0, -1)) === figureKey
				? previous
				: undefined,
		enabled: Boolean(budgetId),
	});
}

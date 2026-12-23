import {
	hashKey,
	skipToken,
	useInfiniteQuery,
	useQuery,
} from "@tanstack/react-query";
import {
	type CashFlowGrouping,
	type CashFlowReport,
	setCashFlowGroupingParam,
} from "@/lib/contracts/cash-flow";
import type {
	IncomeExpenseReport,
	NetWorthReport,
	SpendingBreakdownReport,
	SpendingTrendsReport,
} from "@/lib/contracts/planning";
import { queryKeys } from "@/lib/contracts/query-keys";
import type { ReportComparisonKind } from "@/lib/contracts/report-comparison";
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

/**
 * A report with its headline comparison. It stays on screen while only its view
 * options change, such as the comparison; `queryKey` ends with them for that.
 * `setViewParams` adds any others to the request.
 */
function useComparedReport<T>(
	budgetId: string,
	report: string,
	queryKey: readonly unknown[],
	period: ReportPeriod,
	filters: ReportFilters,
	comparison: ReportComparisonKind,
	fallbackMessage: string,
	setViewParams?: (params: URLSearchParams) => void,
	options?: { refetchOnMount?: boolean },
) {
	const reportKey = hashKey(queryKey.slice(0, -1));
	return useQuery({
		queryKey,
		queryFn: () => {
			const params = reportParams(period, filters);
			setViewParams?.(params);
			params.set("comparison", comparison);
			return fetchReport<T>(
				`/api/budgets/${budgetId}/reports/${report}?${params}`,
				fallbackMessage,
			);
		},
		placeholderData: <Data>(
			previous: Data | undefined,
			previousQuery: { queryKey: readonly unknown[] } | undefined,
		) =>
			previousQuery &&
			hashKey(previousQuery.queryKey.slice(0, -1)) === reportKey
				? previous
				: undefined,
		enabled: Boolean(budgetId),
		...options,
	});
}

export function useSpendingBreakdown(
	budgetId: string,
	period: ReportPeriod,
	filters: ReportFilters,
	comparison: ReportComparisonKind,
) {
	return useComparedReport<SpendingBreakdownReport>(
		budgetId,
		"spending-breakdown",
		queryKeys.spendingBreakdown(budgetId, period, filters, comparison),
		period,
		filters,
		comparison,
		"Failed to fetch spending breakdown report",
	);
}

export function useSpendingTrends(
	budgetId: string,
	period: ReportPeriod,
	filters: ReportFilters,
	comparison: ReportComparisonKind,
) {
	return useComparedReport<SpendingTrendsReport>(
		budgetId,
		"spending-trends",
		queryKeys.spendingTrends(budgetId, period, filters, comparison),
		period,
		filters,
		comparison,
		"Failed to fetch spending trends report",
	);
}

export function useIncomeExpense(
	budgetId: string,
	period: ReportPeriod,
	filters: ReportFilters,
	grouping: ReportGroupingMode,
	comparison: ReportComparisonKind,
) {
	return useComparedReport<IncomeExpenseReport>(
		budgetId,
		"income-expense",
		queryKeys.incomeExpense(budgetId, period, filters, grouping, comparison),
		period,
		filters,
		comparison,
		"Failed to fetch income vs expense report",
		(params) => setReportGroupingParam(params, grouping),
	);
}

export function useCashFlow(
	budgetId: string,
	period: ReportPeriod,
	filters: ReportFilters,
	grouping: CashFlowGrouping,
	comparison: ReportComparisonKind,
	options?: { refetchOnMount?: boolean },
) {
	return useComparedReport<CashFlowReport>(
		budgetId,
		"cash-flow",
		queryKeys.cashFlow(budgetId, period, filters, grouping, comparison),
		period,
		filters,
		comparison,
		"Failed to fetch cash flow report",
		(params) => setCashFlowGroupingParam(params, grouping),
		options,
	);
}

export function useNetWorth(
	budgetId: string,
	period: ReportPeriod,
	filters: ReportFilters,
	comparison: ReportComparisonKind,
) {
	return useComparedReport<NetWorthReport>(
		budgetId,
		"net-worth",
		queryKeys.netWorth(budgetId, period, filters, comparison),
		period,
		filters,
		comparison,
		"Failed to fetch net worth report",
	);
}

/**
 * The ledger lines behind one figure, a page at a time. A new search keeps the
 * figure's previous rows until its own arrive; a new figure doesn't. Asks for
 * nothing while the `target` is `null`.
 */
export function useReportDrillDown(
	budgetId: string,
	period: ReportPeriod,
	filters: ReportFilters,
	target: ReportDrillDownTargetInput | null,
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
		queryFn:
			target === null
				? skipToken
				: ({ pageParam }: { pageParam: string | undefined }) => {
						const params = reportParams(period, filters);
						setReportDrillDownParams(params, {
							target,
							search,
							cursor: pageParam,
						});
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

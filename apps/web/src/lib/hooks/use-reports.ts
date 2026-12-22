import { useQuery } from "@tanstack/react-query";
import type {
	IncomeExpenseReport,
	NetWorthReport,
	SpendingBreakdownReport,
} from "@/lib/contracts/planning";
import { queryKeys } from "@/lib/contracts/query-keys";
import {
	type ReportFilters,
	setReportFiltersParam,
} from "@/lib/contracts/report-filters";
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

export function useIncomeExpense(
	budgetId: string,
	period: ReportPeriod,
	filters: ReportFilters,
) {
	return useQuery({
		queryKey: queryKeys.incomeExpense(budgetId, period, filters),
		queryFn: () =>
			fetchReport<IncomeExpenseReport>(
				`/api/budgets/${budgetId}/reports/income-expense?${reportParams(period, filters)}`,
				"Failed to fetch income vs expense report",
			),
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

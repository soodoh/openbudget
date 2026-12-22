import { useQuery } from "@tanstack/react-query";
import type {
	IncomeExpenseReport,
	NetWorthReport,
	SpendingBreakdownReport,
} from "@/lib/contracts/planning";
import { queryKeys } from "@/lib/contracts/query-keys";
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

export function useSpendingBreakdown(budgetId: string, period: ReportPeriod) {
	return useQuery({
		queryKey: queryKeys.spendingBreakdown(budgetId, period),
		queryFn: () =>
			fetchReport<SpendingBreakdownReport>(
				`/api/budgets/${budgetId}/reports/spending-breakdown?${reportPeriodParams(period)}`,
				"Failed to fetch spending breakdown report",
			),
		enabled: Boolean(budgetId),
	});
}

export function useIncomeExpense(budgetId: string, period: ReportPeriod) {
	return useQuery({
		queryKey: queryKeys.incomeExpense(budgetId, period),
		queryFn: () =>
			fetchReport<IncomeExpenseReport>(
				`/api/budgets/${budgetId}/reports/income-expense?${reportPeriodParams(period)}`,
				"Failed to fetch income vs expense report",
			),
		enabled: Boolean(budgetId),
	});
}

export function useNetWorth(budgetId: string, period: ReportPeriod) {
	return useQuery({
		queryKey: queryKeys.netWorth(budgetId, period),
		queryFn: () =>
			fetchReport<NetWorthReport>(
				`/api/budgets/${budgetId}/reports/net-worth?${reportPeriodParams(period)}`,
				"Failed to fetch net worth report",
			),
		enabled: Boolean(budgetId),
	});
}

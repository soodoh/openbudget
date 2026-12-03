import { useQuery } from "@tanstack/react-query";
import type { Month } from "@/lib/contracts/common";
import type {
	IncomeExpenseReport,
	NetWorthReport,
	SpendingBreakdownReport,
} from "@/lib/contracts/planning";
import { queryKeys } from "@/lib/contracts/query-keys";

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

export function useSpendingBreakdown(
	budgetId: string,
	startMonth: Month,
	endMonth: Month,
) {
	return useQuery({
		queryKey: queryKeys.spendingBreakdown(budgetId, startMonth, endMonth),
		queryFn: () => {
			const params = new URLSearchParams({ startMonth, endMonth });
			return fetchReport<SpendingBreakdownReport>(
				`/api/budgets/${budgetId}/reports/spending-breakdown?${params.toString()}`,
				"Failed to fetch spending breakdown report",
			);
		},
		enabled: Boolean(budgetId && startMonth && endMonth),
	});
}

export function useIncomeExpense(
	budgetId: string,
	startMonth: Month,
	endMonth: Month,
) {
	return useQuery({
		queryKey: queryKeys.incomeExpense(budgetId, startMonth, endMonth),
		queryFn: () => {
			const params = new URLSearchParams({ startMonth, endMonth });
			return fetchReport<IncomeExpenseReport>(
				`/api/budgets/${budgetId}/reports/income-expense?${params.toString()}`,
				"Failed to fetch income vs expense report",
			);
		},
		enabled: Boolean(budgetId && startMonth && endMonth),
	});
}

export function useNetWorth(
	budgetId: string,
	startMonth: Month,
	endMonth: Month,
) {
	return useQuery({
		queryKey: queryKeys.netWorth(budgetId, startMonth, endMonth),
		queryFn: () => {
			const params = new URLSearchParams({ startMonth, endMonth });
			return fetchReport<NetWorthReport>(
				`/api/budgets/${budgetId}/reports/net-worth?${params.toString()}`,
				"Failed to fetch net worth report",
			);
		},
		enabled: Boolean(budgetId && startMonth && endMonth),
	});
}

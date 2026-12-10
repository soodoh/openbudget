import { useQuery } from "@tanstack/react-query";
import type { Month } from "../contracts/common";
import { queryKeys } from "../contracts/query-keys";
import type { RecurringMonthDto } from "../contracts/recurring";

export function useRecurringMonth(budgetId: string, month: Month) {
	return useQuery({
		queryKey: queryKeys.recurringMonth(budgetId, month),
		queryFn: async () => {
			const params = new URLSearchParams({ month });
			const res = await fetch(
				`/api/budgets/${budgetId}/recurring?${params.toString()}`,
			);
			if (!res.ok) {
				const data = (await res.json().catch(() => null)) as {
					error?: string;
				} | null;
				throw new Error(
					data?.error || "Failed to fetch Scheduled Transaction occurrences",
				);
			}
			return res.json() as Promise<RecurringMonthDto>;
		},
	});
}

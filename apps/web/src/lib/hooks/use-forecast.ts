import { useQuery } from "@tanstack/react-query";
import type { Month } from "../contracts/common";
import type { ForecastMonthSummary } from "../contracts/forecast";
import { queryKeys } from "../contracts/query-keys";
import { readErrorMessage } from "./read-error-message";

export function useForecastMonth(
	budgetId: string,
	month: Month,
	enabled = true,
) {
	return useQuery({
		queryKey: queryKeys.forecastMonth(budgetId, month),
		enabled: Boolean(budgetId) && enabled,
		queryFn: async () => {
			const res = await fetch(
				`/api/budgets/${budgetId}/forecast/month?month=${encodeURIComponent(month)}`,
			);
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(res, "Failed to load Forecast Month"),
				);
			}
			return res.json() as Promise<ForecastMonthSummary>;
		},
	});
}

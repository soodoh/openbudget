import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "../contracts/query-keys";
import type { BudgetMoveBatch } from "../contracts/recent-moves";

export function useRecentMoves(budgetId: string, categoryId?: string) {
	return useQuery({
		queryKey: queryKeys.recentMoves(budgetId, categoryId),
		queryFn: async ({ signal }) => {
			const search =
				categoryId === undefined
					? ""
					: `?${new URLSearchParams({ categoryId })}`;
			const response = await fetch(
				`/api/budgets/${budgetId}/recent-moves${search}`,
				{ signal },
			);
			if (!response.ok) throw new Error("Could not load Recent Moves.");
			return response.json() as Promise<BudgetMoveBatch[]>;
		},
	});
}

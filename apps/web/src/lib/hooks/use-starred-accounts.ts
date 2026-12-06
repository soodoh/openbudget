import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/contracts/query-keys";
import type { SetStarredAccountInput } from "@/lib/contracts/starred-accounts";
import { ledgerRequest } from "./use-accounts";

export function useStarredAccounts(userId: string, budgetId: string) {
	const client = useQueryClient();
	const queryKey = queryKeys.starredAccounts(userId, budgetId);
	const url = `/api/budgets/${encodeURIComponent(budgetId)}/starred-accounts`;
	const stars = useQuery({
		queryKey,
		queryFn: () => ledgerRequest<string[]>(url),
	});
	const setStarred = useMutation({
		mutationFn: (input: SetStarredAccountInput) =>
			ledgerRequest<{ ok: true }>(url, "PUT", input),
		onSuccess: () => client.invalidateQueries({ queryKey }),
	});
	return { stars, setStarred };
}

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	SavedFocusedView,
	SaveFocusedViewInput,
} from "../contracts/focused-views";
import { queryKeys } from "../contracts/query-keys";

export function useFocusedViews(budgetId: string, enabled = true) {
	return useQuery({
		queryKey: queryKeys.focusedViews(budgetId),
		enabled,
		queryFn: async () => {
			const res = await fetch(`/api/budgets/${budgetId}/focused-views`);
			if (!res.ok) throw new Error("Failed to load saved Focused Views");
			return res.json() as Promise<SavedFocusedView[]>;
		},
	});
}

type FocusedViewChange =
	| { kind: "save"; id?: string; input: SaveFocusedViewInput }
	| { kind: "delete"; id: string }
	| { kind: "reorder"; viewIds: string[] };

export function useChangeFocusedView(budgetId: string) {
	const client = useQueryClient();
	const key = queryKeys.focusedViews(budgetId);
	return useMutation({
		mutationFn: async (change: FocusedViewChange) => {
			const base = `/api/budgets/${budgetId}/focused-views`;
			const url = "id" in change && change.id ? `${base}/${change.id}` : base;
			const res = await fetch(
				url,
				change.kind === "delete"
					? { method: "DELETE" }
					: {
							method: change.kind === "save" && !change.id ? "POST" : "PUT",
							headers: { "Content-Type": "application/json" },
							body: JSON.stringify(
								change.kind === "save"
									? change.input
									: { viewIds: change.viewIds },
							),
						},
			);
			if (!res.ok) {
				const body = (await res.json().catch(() => null)) as {
					error?: string;
				} | null;
				throw new Error(body?.error ?? "Could not change Focused Views");
			}
		},
		onSettled: () => client.invalidateQueries({ queryKey: key }),
	});
}

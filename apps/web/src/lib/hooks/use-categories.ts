import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
	invalidateBudgetFinancialQueries,
	queryKeys,
} from "../contracts/query-keys";

interface CategoryRequest {
	path: string;
	method: "POST" | "PATCH" | "PUT" | "DELETE";
	body?: object;
}

function useCategoryMutation<Input, Output = { ok: true }>(
	budgetId: string,
	request: (input: Input) => CategoryRequest,
	{ removesCategories = false } = {},
) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (input: Input) => {
			const { path, method, body } = request(input);
			const res = await fetch(`/api/budgets/${budgetId}/categories${path}`, {
				method,
				...(body === undefined
					? {}
					: {
							headers: { "Content-Type": "application/json" },
							body: JSON.stringify(body),
						}),
			});
			if (!res.ok) {
				const data = (await res.json().catch(() => null)) as {
					error?: string;
				} | null;
				throw new Error(data?.error ?? "Category request failed");
			}
			return res.json() as Promise<Output>;
		},
		onSuccess: () =>
			Promise.all([
				invalidateBudgetFinancialQueries(queryClient, budgetId),
				// Deleting a Category or Category Group cascades to saved view membership.
				removesCategories &&
					queryClient.invalidateQueries({
						queryKey: queryKeys.focusedViews(budgetId),
					}),
			]),
	});
}

export function useCreateCategoryGroup(budgetId: string) {
	return useCategoryMutation<{ name: string }, { id: string; name: string }>(
		budgetId,
		(body) => ({ path: "/groups", method: "POST", body }),
	);
}

export function useRenameCategoryGroup(budgetId: string) {
	return useCategoryMutation<{ groupId: string; name: string }>(
		budgetId,
		({ groupId, name }) => ({
			path: `/groups/${groupId}`,
			method: "PATCH",
			body: { name },
		}),
	);
}

export function useSetCategoryGroupHidden(budgetId: string) {
	return useCategoryMutation<{ groupId: string; isHidden: boolean }>(
		budgetId,
		({ groupId, isHidden }) => ({
			path: `/groups/${groupId}`,
			method: "PATCH",
			body: { isHidden },
		}),
	);
}

export function useDeleteCategoryGroup(budgetId: string) {
	return useCategoryMutation<string>(
		budgetId,
		(groupId) => ({ path: `/groups/${groupId}`, method: "DELETE" }),
		{ removesCategories: true },
	);
}

export function useCreateCategory(budgetId: string) {
	return useCategoryMutation<
		{ groupId: string; name: string },
		{ id: string; name: string }
	>(budgetId, (body) => ({ path: "", method: "POST", body }));
}

export function useRenameCategory(budgetId: string) {
	return useCategoryMutation<{ categoryId: string; name: string }>(
		budgetId,
		({ categoryId, name }) => ({
			path: `/${categoryId}`,
			method: "PATCH",
			body: { name },
		}),
	);
}

export function useUpdateCategoryNotes(budgetId: string) {
	return useCategoryMutation<{ categoryId: string; notes: string | null }>(
		budgetId,
		({ categoryId, notes }) => ({
			path: `/${categoryId}`,
			method: "PATCH",
			body: { notes },
		}),
	);
}

export function useSetCategoryHidden(budgetId: string) {
	return useCategoryMutation<{ categoryId: string; isHidden: boolean }>(
		budgetId,
		({ categoryId, isHidden }) => ({
			path: `/${categoryId}`,
			method: "PATCH",
			body: { isHidden },
		}),
	);
}

export function useDeleteCategory(budgetId: string) {
	return useCategoryMutation<
		string | { categoryId: string; reassignToCategoryId: string }
	>(
		budgetId,
		(input) => ({
			path:
				typeof input === "string"
					? `/${input}`
					: `/${input.categoryId}?${new URLSearchParams({ reassignToCategoryId: input.reassignToCategoryId })}`,
			method: "DELETE",
		}),
		{ removesCategories: true },
	);
}

export function useReorderGroups(budgetId: string) {
	return useCategoryMutation<string[]>(budgetId, (orderedIds) => ({
		path: "/groups/reorder",
		method: "PUT",
		body: { orderedIds },
	}));
}

export function useReorderCategories(budgetId: string) {
	return useCategoryMutation<{ groupId: string; orderedIds: string[] }>(
		budgetId,
		(body) => ({ path: "/reorder", method: "PUT", body }),
	);
}

export function useMoveCategory(budgetId: string) {
	return useCategoryMutation<{
		categoryId: string;
		targetGroupId: string;
		sortOrder: number;
	}>(budgetId, ({ categoryId, ...body }) => ({
		path: `/${categoryId}/move`,
		method: "PUT",
		body,
	}));
}

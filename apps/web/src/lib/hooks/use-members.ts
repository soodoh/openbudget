import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	AddMemberInput,
	BudgetMemberDto,
	UpdateMemberRoleInput,
} from "../contracts/planning";
import { queryKeys } from "../contracts/query-keys";

export function useMembers(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.members(budgetId),
		queryFn: async () => {
			const res = await fetch(`/api/budgets/${budgetId}/members`);
			if (!res.ok) throw new Error("Failed to fetch budget members");
			return res.json() as Promise<BudgetMemberDto[]>;
		},
	});
}

export function useAddMember(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (input: AddMemberInput) => {
			const res = await fetch(`/api/budgets/${budgetId}/members`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(input),
			});
			if (!res.ok) throw new Error("Failed to add budget member");
			return res.json() as Promise<BudgetMemberDto>;
		},
		onSuccess: () =>
			queryClient.invalidateQueries({ queryKey: queryKeys.members(budgetId) }),
	});
}

export function useUpdateMemberRole(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async ({
			memberId,
			role,
		}: UpdateMemberRoleInput & { memberId: string }) => {
			const res = await fetch(`/api/budgets/${budgetId}/members/${memberId}`, {
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ role }),
			});
			if (!res.ok) throw new Error("Failed to update budget member role");
		},
		onSuccess: () =>
			queryClient.invalidateQueries({ queryKey: queryKeys.members(budgetId) }),
	});
}

export function useRemoveMember(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (memberId: string) => {
			const res = await fetch(`/api/budgets/${budgetId}/members/${memberId}`, {
				method: "DELETE",
			});
			if (!res.ok) throw new Error("Failed to remove budget member");
		},
		onSuccess: () =>
			queryClient.invalidateQueries({ queryKey: queryKeys.members(budgetId) }),
	});
}

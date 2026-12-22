import {
	type QueryClient,
	useMutation,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import type { InviteRole } from "../contracts/common";
import type {
	AddMemberInput,
	BudgetInviteSummary,
	BudgetMemberDto,
	TransferOwnershipInput,
	UpdateMemberRoleInput,
} from "../contracts/planning";
import { queryKeys } from "../contracts/query-keys";

export class BudgetMemberRequestError extends Error {
	constructor(
		message: string,
		readonly status: number,
	) {
		super(message);
		this.name = "BudgetMemberRequestError";
	}
}

async function requestMembers<T>(
	path: string,
	fallback: string,
	options?: RequestInit,
): Promise<T> {
	const res = await fetch(path, options);
	if (!res.ok) {
		const body = (await res.json().catch(() => null)) as {
			error?: unknown;
		} | null;
		throw new BudgetMemberRequestError(
			typeof body?.error === "string" ? body.error : fallback,
			res.status,
		);
	}
	return res.json() as Promise<T>;
}

function membersUrl(budgetId: string, memberId?: string) {
	const path = `/api/budgets/${encodeURIComponent(budgetId)}/members`;
	return memberId === undefined
		? path
		: `${path}/${encodeURIComponent(memberId)}`;
}

function invalidateMembership(queryClient: QueryClient, budgetId: string) {
	return Promise.all([
		queryClient.invalidateQueries({ queryKey: queryKeys.members(budgetId) }),
		queryClient.invalidateQueries({ queryKey: queryKeys.budgets() }),
	]);
}

export function useMembers(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.members(budgetId),
		queryFn: () =>
			requestMembers<BudgetMemberDto[]>(
				membersUrl(budgetId),
				"Failed to fetch budget members",
			),
	});
}

export function useAddMember(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (input: AddMemberInput) =>
			requestMembers<BudgetMemberDto>(
				membersUrl(budgetId),
				"Failed to add budget member",
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(input),
				},
			),
		onSuccess: () => invalidateMembership(queryClient, budgetId),
	});
}

export function useUpdateMemberRole(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({
			memberId,
			role,
		}: UpdateMemberRoleInput & { memberId: string }) =>
			requestMembers<{ ok: true }>(
				membersUrl(budgetId, memberId),
				"Failed to update budget member role",
				{
					method: "PATCH",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ role }),
				},
			),
		onSuccess: () => invalidateMembership(queryClient, budgetId),
	});
}

export function useRemoveMember(
	budgetId: string,
	onSelfRemoved: () => Promise<void>,
) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({ memberId }: { memberId: string; isSelf: boolean }) =>
			requestMembers<{ ok: true }>(
				membersUrl(budgetId, memberId),
				"Failed to remove budget member",
				{ method: "DELETE" },
			),
		onSuccess: async (_, { isSelf }) => {
			// Leave settings before the refreshed budget list drops this budget.
			if (isSelf) await onSelfRemoved();
			await invalidateMembership(queryClient, budgetId);
		},
	});
}

export function useInvites(budgetId: string, enabled = true) {
	return useQuery({
		queryKey: queryKeys.invites(budgetId),
		queryFn: () =>
			requestMembers<BudgetInviteSummary[]>(
				invitesUrl(budgetId),
				"Failed to fetch invite links",
			),
		enabled,
	});
}

export function useCreateInvite(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (input: { role: InviteRole }) =>
			requestMembers<{ invite: { id: string }; token: string }>(
				invitesUrl(budgetId),
				"Failed to create invite link",
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(input),
				},
			),
		onSuccess: () =>
			queryClient.invalidateQueries({ queryKey: queryKeys.invites(budgetId) }),
	});
}

export function useRevokeInvite(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (inviteId: string) =>
			requestMembers<{ ok: true }>(
				`${invitesUrl(budgetId)}/${encodeURIComponent(inviteId)}`,
				"Failed to revoke invite link",
				{ method: "DELETE" },
			),
		onSuccess: () =>
			queryClient.invalidateQueries({ queryKey: queryKeys.invites(budgetId) }),
	});
}

export function useLeaveBudget(
	budgetId: string,
	onLeft: () => Promise<void> | void,
) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: () =>
			requestMembers<{ ok: true }>(
				`${membersUrl(budgetId)}/leave`,
				"Failed to leave budget",
				{ method: "POST" },
			),
		onSuccess: async () => {
			// Leave the Budget's pages before the refreshed list drops it.
			await onLeft();
			await invalidateMembership(queryClient, budgetId);
		},
	});
}

export function useTransferOwnership(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (input: TransferOwnershipInput) =>
			requestMembers<{ ok: true }>(
				`${membersUrl(budgetId)}/transfer-ownership`,
				"Failed to transfer ownership",
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(input),
				},
			),
		onSuccess: () => invalidateMembership(queryClient, budgetId),
	});
}

/** Redeems a Shareable Invite Link for the signed-in user. */
export async function redeemInvite(
	token: string,
): Promise<{ budgetId: string; role: InviteRole }> {
	return requestMembers("/api/invites/redeem", "Failed to redeem invite link", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ token }),
	});
}

function invitesUrl(budgetId: string) {
	return `/api/budgets/${encodeURIComponent(budgetId)}/invites`;
}

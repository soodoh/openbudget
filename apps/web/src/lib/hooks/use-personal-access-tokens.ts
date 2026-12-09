import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	CreatedPersonalAccessToken,
	CreatePersonalAccessTokenInput,
	PersonalAccessTokenSummary,
} from "@/lib/contracts/personal-access-tokens";
import { queryKeys } from "@/lib/contracts/query-keys";
import { ledgerRequest } from "@/lib/hooks/use-accounts";

const tokensUrl = "/api/settings/personal-access-tokens";

export function usePersonalAccessTokens() {
	return useQuery({
		queryKey: queryKeys.personalAccessTokens(),
		queryFn: () => ledgerRequest<PersonalAccessTokenSummary[]>(tokensUrl),
	});
}

function useTokenMutation<T, Input>(mutationFn: (input: Input) => Promise<T>) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn,
		onSettled: () =>
			queryClient.invalidateQueries({
				queryKey: queryKeys.personalAccessTokens(),
			}),
	});
}

export function useCreatePersonalAccessToken() {
	return useTokenMutation((input: CreatePersonalAccessTokenInput) =>
		ledgerRequest<CreatedPersonalAccessToken>(tokensUrl, "POST", input),
	);
}

export function useRevokePersonalAccessToken() {
	return useTokenMutation((tokenId: string) =>
		ledgerRequest<{ ok: true }>(
			`${tokensUrl}/${encodeURIComponent(tokenId)}`,
			"DELETE",
		),
	);
}

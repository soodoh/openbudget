import { useQuery } from "@tanstack/react-query";
import type {
	CreateTagInput,
	DeleteTagResult,
	ReorderTagsInput,
	TagSummary,
	UpdateTagInput,
} from "@/lib/contracts/ledger";
import { queryKeys } from "@/lib/contracts/query-keys";
import { ledgerRequest, useLedgerMutation } from "@/lib/hooks/use-accounts";

const tagsUrl = (budgetId: string) =>
	`/api/budgets/${encodeURIComponent(budgetId)}/tags`;
const tagUrl = (budgetId: string, tagId: string) =>
	`${tagsUrl(budgetId)}/${encodeURIComponent(tagId)}`;

export function useTags(
	budgetId: string,
	options?: { includeArchived?: boolean },
) {
	const includeArchived = options?.includeArchived ?? true;
	const url = includeArchived
		? tagsUrl(budgetId)
		: `${tagsUrl(budgetId)}?includeArchived=false`;
	return useQuery({
		queryKey: includeArchived
			? queryKeys.tags(budgetId)
			: [...queryKeys.tags(budgetId), "active"],
		queryFn: () => ledgerRequest<TagSummary[]>(url),
		enabled: Boolean(budgetId),
	});
}

export function useCreateTag(budgetId: string) {
	return useLedgerMutation(budgetId, (input: CreateTagInput) =>
		ledgerRequest<TagSummary>(tagsUrl(budgetId), "POST", input),
	);
}

export function useUpdateTag(budgetId: string) {
	return useLedgerMutation(
		budgetId,
		({ tagId, ...input }: UpdateTagInput & { tagId: string }) =>
			ledgerRequest<TagSummary>(tagUrl(budgetId, tagId), "PATCH", input),
	);
}

export function useReorderTags(budgetId: string) {
	return useLedgerMutation(budgetId, (input: ReorderTagsInput) =>
		ledgerRequest<TagSummary[]>(`${tagsUrl(budgetId)}/reorder`, "PUT", input),
	);
}

export function useDeleteTag(budgetId: string) {
	return useLedgerMutation(budgetId, (tagId: string) =>
		ledgerRequest<DeleteTagResult>(tagUrl(budgetId, tagId), "DELETE"),
	);
}

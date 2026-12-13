import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AttachmentSummary } from "@/lib/contracts/ledger";
import { queryKeys } from "@/lib/contracts/query-keys";
import { LedgerRequestError, ledgerRequest } from "@/lib/hooks/use-accounts";

const budgetUrl = (budgetId: string) =>
	`/api/budgets/${encodeURIComponent(budgetId)}`;
const listUrl = (budgetId: string, transactionId: string) =>
	`${budgetUrl(budgetId)}/transactions/${encodeURIComponent(transactionId)}/attachments`;

/** The authenticated route that serves an Attachment's file. */
export const attachmentFileUrl = (budgetId: string, attachmentId: string) =>
	`${budgetUrl(budgetId)}/attachments/${encodeURIComponent(attachmentId)}`;

export function useAttachments(budgetId: string, transactionId: string) {
	return useQuery({
		queryKey: queryKeys.transactionAttachments(budgetId, transactionId),
		queryFn: () =>
			ledgerRequest<AttachmentSummary[]>(listUrl(budgetId, transactionId)),
	});
}

async function uploadAttachment(
	budgetId: string,
	transactionId: string,
	file: File,
): Promise<AttachmentSummary> {
	const form = new FormData();
	form.append("file", file);
	const response = await fetch(listUrl(budgetId, transactionId), {
		method: "POST",
		body: form,
	});
	if (!response.ok) {
		const body = await response.json().catch(() => null);
		throw new LedgerRequestError(
			response.status,
			body,
			typeof body?.error === "string"
				? body.error
				: `Upload failed (${response.status})`,
		);
	}
	return response.json();
}

function useRefreshAttachments(budgetId: string, transactionId: string) {
	const client = useQueryClient();
	return () => {
		// The Register's rows carry the Attachment count and filter on it. Don't
		// hold the panel's mutation open while the whole list refetches.
		void client.invalidateQueries({
			queryKey: queryKeys.transactions(budgetId),
		});
		return client.invalidateQueries({
			queryKey: queryKeys.transactionAttachments(budgetId, transactionId),
		});
	};
}

export function useUploadAttachment(budgetId: string, transactionId: string) {
	return useMutation({
		mutationFn: (file: File) => uploadAttachment(budgetId, transactionId, file),
		onSuccess: useRefreshAttachments(budgetId, transactionId),
	});
}

export function useDeleteAttachment(budgetId: string, transactionId: string) {
	return useMutation({
		mutationFn: (attachmentId: string) =>
			ledgerRequest<{ ok: true }>(
				attachmentFileUrl(budgetId, attachmentId),
				"DELETE",
			),
		onSuccess: useRefreshAttachments(budgetId, transactionId),
	});
}

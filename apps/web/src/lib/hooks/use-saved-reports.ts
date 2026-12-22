import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/contracts/query-keys";
import type {
	SavedReport,
	SaveReportInput,
	UpdateSavedReportInput,
} from "@/lib/contracts/saved-reports";
import { readErrorMessage } from "./read-error-message";

const savedReportsUrl = (budgetId: string) =>
	`/api/budgets/${budgetId}/saved-reports`;

const savedReportUrl = (budgetId: string, reportId: string) =>
	`${savedReportsUrl(budgetId)}/${reportId}`;

async function sendSavedReport<T>(
	url: string,
	method: string,
	failure: string,
	body?: unknown,
): Promise<T> {
	const res = await fetch(url, {
		method,
		...(body !== undefined && {
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		}),
	});
	if (!res.ok) throw new Error(await readErrorMessage(res, failure));
	return res.json() as Promise<T>;
}

/** Refreshes the list after a change, whether or not the server took it. */
function useSavedReportMutation<Input, Result>(
	budgetId: string,
	mutationFn: (input: Input) => Promise<Result>,
) {
	const client = useQueryClient();
	return useMutation({
		mutationFn,
		onSettled: () =>
			client.invalidateQueries({ queryKey: queryKeys.savedReports(budgetId) }),
	});
}

/** The Budget's Saved Reports, in their shared order. */
export function useSavedReports(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.savedReports(budgetId),
		queryFn: async () => {
			const res = await fetch(savedReportsUrl(budgetId));
			if (!res.ok) throw new Error("Failed to load Saved Reports");
			return res.json() as Promise<SavedReport[]>;
		},
		// Which filters a report loads with depends on records changed elsewhere,
		// such as a merged Payee, so a list is never kept to be shown later.
		gcTime: 0,
	});
}

export function useSaveReport(budgetId: string) {
	return useSavedReportMutation(budgetId, (input: SaveReportInput) =>
		sendSavedReport<SavedReport>(
			savedReportsUrl(budgetId),
			"POST",
			"Could not save the report",
			input,
		),
	);
}

/** Renames a Saved Report, or saves a new setup over it. */
export function useUpdateSavedReport(budgetId: string) {
	return useSavedReportMutation(
		budgetId,
		({
			reportId,
			changes,
		}: {
			reportId: string;
			changes: UpdateSavedReportInput;
		}) =>
			sendSavedReport<SavedReport>(
				savedReportUrl(budgetId, reportId),
				"PATCH",
				"Could not save the report",
				changes,
			),
	);
}

export function useReorderSavedReports(budgetId: string) {
	return useSavedReportMutation(budgetId, (reportIds: string[]) =>
		sendSavedReport<{ ok: true }>(
			savedReportsUrl(budgetId),
			"PUT",
			"Could not reorder the reports",
			{ reportIds },
		),
	);
}

export function useDeleteSavedReport(budgetId: string) {
	return useSavedReportMutation(budgetId, (reportId: string) =>
		sendSavedReport<{ ok: true }>(
			savedReportUrl(budgetId, reportId),
			"DELETE",
			"Could not delete the report",
		),
	);
}

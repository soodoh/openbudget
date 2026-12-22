import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/contracts/query-keys";
import type {
	SavedReport,
	SaveReportInput,
} from "@/lib/contracts/saved-reports";
import { readErrorMessage } from "./read-error-message";

const savedReportsUrl = (budgetId: string) =>
	`/api/budgets/${budgetId}/saved-reports`;

/** The Budget's Saved Reports, in their shared order. */
export function useSavedReports(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.savedReports(budgetId),
		queryFn: async () => {
			const res = await fetch(savedReportsUrl(budgetId));
			if (!res.ok) throw new Error("Failed to load Saved Reports");
			return res.json() as Promise<SavedReport[]>;
		},
	});
}

export function useSaveReport(budgetId: string) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: async (input: SaveReportInput) => {
			const res = await fetch(savedReportsUrl(budgetId), {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(input),
			});
			if (!res.ok)
				throw new Error(
					await readErrorMessage(res, "Could not save the report"),
				);
			return res.json() as Promise<SavedReport>;
		},
		onSettled: () =>
			client.invalidateQueries({ queryKey: queryKeys.savedReports(budgetId) }),
	});
}

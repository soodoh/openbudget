import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
	MigrationCommitInput,
	MigrationCommitResult,
	MigrationPreview,
	MigrationPreviewInput,
	YnabListPlansInput,
	YnabPlanSummary,
} from "../contracts/migration";
import { queryKeys } from "../contracts/query-keys";

async function postMigration<T>(path: string, input: object): Promise<T> {
	const res = await fetch(`/api/budgets/import${path}`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(input),
	});
	if (!res.ok) {
		const body = (await res.json().catch(() => null)) as {
			error?: string;
		} | null;
		throw new Error(body?.error ?? "Migration Import request failed");
	}
	return res.json() as Promise<T>;
}

/** Lists sanitized YNAB plans using a transient in-memory PAT. */
export function useListYnabPlans() {
	return useMutation({
		gcTime: 0,
		mutationFn: (input: YnabListPlansInput) =>
			postMigration<{ plans: YnabPlanSummary[] }>("/ynab/plans", input),
	});
}

/** Parse & Stage a migration source. The server writes nothing. */
export function useMigrationPreview() {
	return useMutation({
		gcTime: 0,
		mutationFn: (input: MigrationPreviewInput) =>
			postMigration<MigrationPreview>("/preview", input),
	});
}

/** Commit the migration into a brand-new Budget. */
export function useCommitMigrationImport() {
	const queryClient = useQueryClient();
	return useMutation({
		gcTime: 0,
		mutationFn: (input: MigrationCommitInput) =>
			postMigration<MigrationCommitResult>("", input),
		onSuccess: () =>
			queryClient.invalidateQueries({ queryKey: queryKeys.budgets() }),
	});
}

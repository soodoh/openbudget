import { useMutation, useQueryClient } from "@tanstack/react-query";
import type {
	MigrationCommitInput,
	MigrationCommitResult,
	MigrationPreview,
	MigrationPreviewInput,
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

/** Parse & Stage a source file. The server writes nothing. */
export function useMigrationPreview() {
	return useMutation({
		mutationFn: (input: MigrationPreviewInput) =>
			postMigration<MigrationPreview>("/preview", input),
	});
}

/** Restore the file into a new Budget. */
export function useCommitMigrationImport() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (input: MigrationCommitInput) =>
			postMigration<MigrationCommitResult>("", input),
		onSuccess: () =>
			queryClient.invalidateQueries({ queryKey: queryKeys.budgets() }),
	});
}

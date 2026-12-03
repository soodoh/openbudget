import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	ImportColumnMap,
	ImportCommitInput,
	ImportCommitResponse,
	ImportFileType,
	ImportMappingDto,
	ImportPreviewResponse,
} from "@/lib/contracts/planning";
import {
	invalidateBudgetFinancialQueries,
	queryKeys,
} from "@/lib/contracts/query-keys";

async function readErrorMessage(
	res: Response,
	fallback: string,
): Promise<string> {
	try {
		const data = (await res.json()) as { error?: string };
		if (typeof data.error === "string" && data.error.length > 0) {
			return data.error;
		}
	} catch {
		// ignore non-JSON body
	}
	return fallback;
}

export function useImportMappings(budgetId: string) {
	return useQuery({
		queryKey: queryKeys.importMappings(budgetId),
		queryFn: async (): Promise<ImportMappingDto[]> => {
			const res = await fetch(`/api/budgets/${budgetId}/imports/mappings`);
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(res, "Failed to fetch import mappings"),
				);
			}
			return res.json() as Promise<ImportMappingDto[]>;
		},
		enabled: Boolean(budgetId),
	});
}

export function useCreateImportMapping(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (input: {
			name: string;
			fileType: ImportFileType;
			columnMap: ImportColumnMap;
		}): Promise<ImportMappingDto> => {
			const res = await fetch(`/api/budgets/${budgetId}/imports/mappings`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(input),
			});
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(res, "Failed to create import mapping"),
				);
			}
			return res.json() as Promise<ImportMappingDto>;
		},
		onSuccess: () => {
			void queryClient.invalidateQueries({
				queryKey: queryKeys.importMappings(budgetId),
			});
		},
	});
}

export function useDeleteImportMapping(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (mappingId: string): Promise<void> => {
			const res = await fetch(
				`/api/budgets/${budgetId}/imports/mappings/${mappingId}`,
				{ method: "DELETE" },
			);
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(res, "Failed to delete import mapping"),
				);
			}
		},
		onSuccess: () => {
			void queryClient.invalidateQueries({
				queryKey: queryKeys.importMappings(budgetId),
			});
		},
	});
}

export function usePreviewImport(budgetId: string) {
	return useMutation({
		mutationFn: async (
			input: ImportCommitInput,
		): Promise<ImportPreviewResponse> => {
			const res = await fetch(`/api/budgets/${budgetId}/imports/preview`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(input),
			});
			if (!res.ok) {
				throw new Error(
					await readErrorMessage(res, "Failed to preview import"),
				);
			}
			return res.json() as Promise<ImportPreviewResponse>;
		},
	});
}

export function useCommitImport(budgetId: string) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: async (
			input: ImportCommitInput,
		): Promise<ImportCommitResponse> => {
			const res = await fetch(`/api/budgets/${budgetId}/imports/commit`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(input),
			});
			if (!res.ok) {
				throw new Error(await readErrorMessage(res, "Failed to commit import"));
			}
			return res.json() as Promise<ImportCommitResponse>;
		},
		onSuccess: () => {
			void invalidateBudgetFinancialQueries(queryClient, budgetId);
		},
	});
}

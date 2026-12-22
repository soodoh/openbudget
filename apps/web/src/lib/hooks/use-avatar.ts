import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MemberAvatarDto } from "@/lib/contracts/budget";
import type { AvatarMode } from "@/lib/contracts/common";
import { queryKeys } from "@/lib/contracts/query-keys";

async function request<T>(
	path: string,
	fallback: string,
	init?: RequestInit,
): Promise<T> {
	const res = await fetch(path, init);
	if (!res.ok) {
		const body = (await res.json().catch(() => null)) as {
			error?: unknown;
		} | null;
		throw new Error(typeof body?.error === "string" ? body.error : fallback);
	}
	return res.json() as Promise<T>;
}

export function useMyAvatar() {
	return useQuery({
		queryKey: queryKeys.myAvatar(),
		queryFn: () =>
			request<MemberAvatarDto>("/api/settings/avatar", "Failed to load avatar"),
	});
}

/** Avatars are drawn from the budget list and member lists too, so refresh them. */
function useRefreshAvatars() {
	const client = useQueryClient();
	return () =>
		Promise.all([
			client.invalidateQueries({ queryKey: queryKeys.myAvatar() }),
			client.invalidateQueries({ queryKey: queryKeys.budgets() }),
			client.invalidateQueries({ queryKey: ["budget-members"] }),
		]);
}

export function useSetAvatarAppearance() {
	const refresh = useRefreshAvatars();
	return useMutation({
		mutationFn: (input: { mode: AvatarMode; emoji?: string | null }) =>
			request<{ ok: true }>("/api/settings/avatar", "Failed to save avatar", {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(input),
			}),
		onSuccess: refresh,
	});
}

export function useUploadAvatarImage() {
	const refresh = useRefreshAvatars();
	return useMutation({
		mutationFn: (file: File) =>
			request<{ ok: true }>(
				"/api/settings/avatar/image",
				"Failed to upload avatar",
				{ method: "PUT", headers: { "Content-Type": file.type }, body: file },
			),
		onSuccess: refresh,
	});
}

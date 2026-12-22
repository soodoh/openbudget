import { useCallback, useEffect, useRef, useState } from "react";
import type { SetFundAllocationInput } from "@/lib/contracts/goals";

const COMMIT_DELAY_MS = 200;

export type AllocationDrafts = Readonly<
	Record<string, SetFundAllocationInput | undefined>
>;

/**
 * Unsaved **Fund Allocation** edits by account ID. `edit` shows a draft at once
 * and saves it after a pause, `flush` saves it now, and a draft is dropped once
 * its own save settles, falling back to the refreshed (or unchanged) allocation.
 */
export function useAllocationDrafts(
	onCommit: (
		accountId: string,
		input: SetFundAllocationInput,
	) => Promise<unknown>,
) {
	const [drafts, setDrafts] = useState<AllocationDrafts>({});
	const pending = useRef(
		new Map<
			string,
			{ input: SetFundAllocationInput; timer: ReturnType<typeof setTimeout> }
		>(),
	);
	const onCommitRef = useRef(onCommit);
	onCommitRef.current = onCommit;

	const flush = useCallback(async (accountId: string) => {
		const entry = pending.current.get(accountId);
		if (!entry) return;
		clearTimeout(entry.timer);
		pending.current.delete(accountId);
		await onCommitRef.current(accountId, entry.input);
		setDrafts((current) =>
			current[accountId] === entry.input
				? { ...current, [accountId]: undefined }
				: current,
		);
	}, []);

	const edit = useCallback(
		(accountId: string, input: SetFundAllocationInput) => {
			clearTimeout(pending.current.get(accountId)?.timer);
			pending.current.set(accountId, {
				input,
				timer: setTimeout(() => void flush(accountId), COMMIT_DELAY_MS),
			});
			setDrafts((current) => ({ ...current, [accountId]: input }));
		},
		[flush],
	);

	useEffect(() => {
		const edits = pending.current;
		return () => {
			for (const accountId of [...edits.keys()]) void flush(accountId);
		};
	}, [flush]);

	return { drafts, edit, flush };
}

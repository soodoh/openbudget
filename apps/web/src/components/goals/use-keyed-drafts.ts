import { useCallback, useEffect, useRef, useState } from "react";

const COMMIT_DELAY_MS = 200;

export type KeyedDrafts<T> = Readonly<Record<string, T | undefined>>;

/**
 * Unsaved slider edits by key (such as an account ID). `edit` shows a draft at
 * once and saves it after a pause, `flush` saves it now, and a draft is dropped
 * once its own save settles, falling back to the refreshed (or unchanged) value.
 */
export function useKeyedDrafts<T>(
	onCommit: (key: string, input: T) => Promise<unknown>,
) {
	const [drafts, setDrafts] = useState<KeyedDrafts<T>>({});
	const pending = useRef(
		new Map<string, { input: T; timer: ReturnType<typeof setTimeout> }>(),
	);
	const onCommitRef = useRef(onCommit);
	onCommitRef.current = onCommit;

	const flush = useCallback(async (key: string) => {
		const entry = pending.current.get(key);
		if (!entry) return;
		clearTimeout(entry.timer);
		pending.current.delete(key);
		await onCommitRef.current(key, entry.input);
		setDrafts((current) =>
			current[key] === entry.input ? { ...current, [key]: undefined } : current,
		);
	}, []);

	const edit = useCallback(
		(key: string, input: T) => {
			clearTimeout(pending.current.get(key)?.timer);
			pending.current.set(key, {
				input,
				timer: setTimeout(() => void flush(key), COMMIT_DELAY_MS),
			});
			setDrafts((current) => ({ ...current, [key]: input }));
		},
		[flush],
	);

	useEffect(() => {
		const edits = pending.current;
		return () => {
			for (const key of [...edits.keys()]) void flush(key);
		};
	}, [flush]);

	return { drafts, edit, flush };
}

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AssignmentChange, GridCategory } from "@/lib/contracts/budget";
import type { AutoAssignApplyInput } from "@/lib/contracts/planning";
import { queryKeys } from "@/lib/contracts/query-keys";
import { useApplyAutoAssign } from "@/lib/hooks/use-auto-assign";
import {
	isAssignmentConflict,
	useApplyAssignmentBatch,
	useAssignMoney,
} from "@/lib/hooks/use-budget-grid";

interface MonthHistory {
	undo: AssignmentChange[][];
	redo: AssignmentChange[][];
}

const emptyHistory: MonthHistory = { undo: [], redo: [] };

export function useAssignmentHistory(
	budgetId: string,
	month: string,
	showError: (error: Error) => void,
) {
	const queryClient = useQueryClient();
	const [history, setHistory] = useState<Record<string, MonthHistory>>({});
	const [pending, setPending] = useState(false);
	const pendingRef = useRef(false);
	const { mutateAsync: assign } = useAssignMoney(budgetId);
	const { mutateAsync: applyBatch } = useApplyAssignmentBatch(budgetId);
	const { mutateAsync: applyAutoAssign } = useApplyAutoAssign(budgetId);
	const current = history[month] ?? emptyHistory;

	const run = useCallback(
		async (operation: () => Promise<void>) => {
			if (pendingRef.current) return false;
			pendingRef.current = true;
			setPending(true);
			try {
				await operation();
				return true;
			} catch (error) {
				const failure =
					error instanceof Error ? error : new Error(String(error));
				showError(
					isAssignmentConflict(failure)
						? new Error(
								"Assigned amounts changed since this edit. Undo or redo was not applied.",
							)
						: failure,
				);
				return false;
			} finally {
				pendingRef.current = false;
				setPending(false);
			}
		},
		[showError],
	);

	function record(changes: AssignmentChange[]) {
		setHistory((previous) => ({
			...previous,
			[month]: {
				undo: [...(previous[month]?.undo ?? []), changes],
				redo: [],
			},
		}));
	}

	async function editAssignment(category: GridCategory, amount: number) {
		if (amount === category.assigned) return true;
		return run(async () => {
			await assign({ month, categoryId: category.id, amount });
			record([
				{ categoryId: category.id, before: category.assigned, after: amount },
			]);
		});
	}

	async function confirmAutoAssign(input: AutoAssignApplyInput) {
		return run(async () => {
			try {
				await applyAutoAssign(input);
			} catch (error) {
				await queryClient.invalidateQueries({
					queryKey: queryKeys.budgetGrid(budgetId, month),
				});
				throw error;
			}
			record(input.changes);
		});
	}

	const replay = useCallback(
		(direction: "undo" | "redo") => {
			const entry = current[direction].at(-1);
			if (!entry) return;
			void run(async () => {
				await applyBatch({
					month,
					changes:
						direction === "undo"
							? entry.map(({ categoryId, before, after }) => ({
									categoryId,
									before: after,
									after: before,
								}))
							: entry,
				});
				const next =
					direction === "undo"
						? {
								undo: current.undo.slice(0, -1),
								redo: [...current.redo, entry],
							}
						: {
								undo: [...current.undo, entry],
								redo: current.redo.slice(0, -1),
							};
				setHistory((previous) => ({ ...previous, [month]: next }));
			});
		},
		[applyBatch, current, month, run],
	);

	useEffect(() => {
		function handleShortcut(event: KeyboardEvent) {
			if (
				(!event.metaKey && !event.ctrlKey) ||
				event.altKey ||
				event.key.toLowerCase() !== "z" ||
				event.defaultPrevented
			)
				return;
			if (
				event.target instanceof HTMLElement &&
				(event.target.closest(
					'input, textarea, select, [data-slot="dialog-content"]',
				) ||
					event.target.isContentEditable)
			)
				return;
			const direction = event.shiftKey ? "redo" : "undo";
			if (!current[direction].length || pendingRef.current) return;
			event.preventDefault();
			replay(direction);
		}
		window.addEventListener("keydown", handleShortcut);
		return () => window.removeEventListener("keydown", handleShortcut);
	}, [current, replay]);

	return {
		pending,
		editAssignment,
		confirmAutoAssign,
		canUndo: !pending && current.undo.length > 0,
		canRedo: !pending && current.redo.length > 0,
		replay,
	};
}

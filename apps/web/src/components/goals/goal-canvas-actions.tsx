import {
	Archive,
	ArchiveRestore,
	CheckCircle2,
	Pencil,
	RotateCcw,
	Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { GoalDto } from "@/lib/contracts/goals";

/** Edit, complete, archive and delete, in the header of every Goal canvas. */
export function GoalCanvasActions({
	goal,
	readOnly,
	amountLocked,
	onEdit,
	onUpdate,
	onDelete,
}: {
	goal: GoalDto;
	readOnly: boolean;
	amountLocked: boolean;
	onEdit: () => void;
	onUpdate: (
		input: { isCompleted: boolean } | { isArchived: boolean },
	) => Promise<boolean>;
	onDelete: () => void;
}) {
	return (
		<div className="flex flex-wrap items-center gap-1.5">
			<Button
				type="button"
				size="sm"
				variant="outline"
				disabled={amountLocked}
				onClick={onEdit}
				className="h-8 gap-1 text-xs"
			>
				<Pencil className="size-3.5" aria-hidden="true" />
				Edit
			</Button>
			<Button
				type="button"
				size="sm"
				variant="outline"
				disabled={readOnly}
				onClick={() => void onUpdate({ isCompleted: !goal.isCompleted })}
				className="h-8 gap-1 text-xs"
			>
				{goal.isCompleted ? (
					<>
						<RotateCcw className="size-3.5" aria-hidden="true" />
						Reopen
					</>
				) : (
					<>
						<CheckCircle2 className="size-3.5" aria-hidden="true" />
						Complete
					</>
				)}
			</Button>
			<Button
				type="button"
				size="sm"
				variant="outline"
				disabled={readOnly}
				onClick={() => void onUpdate({ isArchived: !goal.isArchived })}
				className="h-8 gap-1 text-xs"
			>
				{goal.isArchived ? (
					<>
						<ArchiveRestore className="size-3.5" aria-hidden="true" />
						Unarchive
					</>
				) : (
					<>
						<Archive className="size-3.5" aria-hidden="true" />
						Archive
					</>
				)}
			</Button>
			<Button
				type="button"
				size="sm"
				variant="ghost"
				disabled={readOnly}
				onClick={onDelete}
				aria-label={`Delete ${goal.name}`}
				className="h-8 gap-1 text-xs text-destructive hover:text-destructive"
			>
				<Trash2 className="size-3.5" aria-hidden="true" />
				Delete
			</Button>
		</div>
	);
}

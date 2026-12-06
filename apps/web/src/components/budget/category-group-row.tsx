import {
	SortableContext,
	useSortable,
	verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
	ChevronDown,
	ChevronRight,
	Ellipsis,
	GripVertical,
	Plus,
} from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import type { GridCategory, GridGroup } from "@/lib/contracts/budget";
import { useAmountEditsLocked, useFormatAmount } from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";
import { CategoryRow } from "./category-row";
import { gridColumns } from "./grid-header";

interface CategoryGroupRowProps {
	group: GridGroup;
	currency: string;
	isCollapsed: boolean;
	dragDisabled: boolean;
	readOnly: boolean;
	assignmentPending: boolean;
	selectedCategoryIds: ReadonlySet<string>;
	onToggleCollapse: (id: string) => void;
	onRenameGroup: (id: string, name: string) => void;
	onSetGroupHidden: (id: string, isHidden: boolean) => void;
	onDeleteGroup: (id: string) => Promise<void>;
	onAddCategory: (groupId: string, name: string) => void;
	onToggleGroupSelection: (ids: string[]) => void;
	onSelectCategory: (id: string) => void;
	onToggleCategorySelection: (id: string) => void;
	onRenameCategory: (id: string, name: string) => void;
	onAssign: (category: GridCategory, amount: number) => void;
	onMove: (category: GridCategory) => void;
	onError: (error: Error) => void;
}

export function CategoryGroupRow({
	group,
	currency,
	isCollapsed,
	dragDisabled,
	readOnly,
	assignmentPending,
	selectedCategoryIds,
	onToggleCollapse,
	onRenameGroup,
	onSetGroupHidden,
	onDeleteGroup,
	onAddCategory,
	onToggleGroupSelection,
	onSelectCategory,
	onToggleCategorySelection,
	onRenameCategory,
	onAssign,
	onMove,
	onError,
}: CategoryGroupRowProps) {
	const formatAmount = useFormatAmount();
	const [nameDraft, setNameDraft] = useState<string | null>(null);
	const [newCategoryName, setNewCategoryName] = useState<string | null>(null);
	const [deleteOpen, setDeleteOpen] = useState(false);
	const [deleting, setDeleting] = useState(false);
	const amountLocked = useAmountEditsLocked(readOnly);
	if (amountLocked && deleteOpen) setDeleteOpen(false);
	const renaming = useRef(false);
	const adding = useRef(false);
	const {
		attributes,
		listeners,
		setNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable({ id: group.id, disabled: dragDisabled });
	const categoryIds = group.categories.map((category) => category.id);
	const selectedCount = categoryIds.filter((id) =>
		selectedCategoryIds.has(id),
	).length;

	function finishRename(save: boolean) {
		if (!renaming.current) return;
		renaming.current = false;
		const name = nameDraft?.trim();
		if (save && name && name !== group.name) onRenameGroup(group.id, name);
		setNameDraft(null);
	}

	function finishAdd(save: boolean) {
		if (!adding.current) return;
		adding.current = false;
		const name = newCategoryName?.trim();
		if (save && name) onAddCategory(group.id, name);
		setNewCategoryName(null);
	}

	return (
		<div
			ref={setNodeRef}
			style={{ transform: CSS.Transform.toString(transform), transition }}
			className={cn(
				"rounded-md border border-border/60",
				isDragging && "opacity-50",
			)}
		>
			<div
				className={cn(
					gridColumns,
					"items-center rounded-t-md bg-muted/50 px-2 py-2",
				)}
			>
				<div className="flex min-w-0 items-center gap-1">
					<button
						{...attributes}
						{...listeners}
						type="button"
						disabled={dragDisabled}
						className="shrink-0 cursor-grab touch-none text-muted-foreground disabled:invisible"
						aria-label={`Drag to reorder ${group.name}`}
					>
						<GripVertical className="size-4" />
					</button>
					<button
						type="button"
						className="shrink-0 text-muted-foreground hover:text-foreground"
						onClick={() => onToggleCollapse(group.id)}
						aria-expanded={!isCollapsed}
						aria-label={`${isCollapsed ? "Expand" : "Collapse"} ${group.name}`}
					>
						{isCollapsed ? (
							<ChevronRight className="size-4" />
						) : (
							<ChevronDown className="size-4" />
						)}
					</button>
					<input
						type="checkbox"
						className="shrink-0 accent-primary"
						aria-label={`Select all in ${group.name}`}
						disabled={!categoryIds.length}
						checked={selectedCount > 0 && selectedCount === categoryIds.length}
						ref={(input) => {
							if (input)
								input.indeterminate =
									selectedCount > 0 && selectedCount < categoryIds.length;
						}}
						onChange={() => onToggleGroupSelection(categoryIds)}
					/>
					{nameDraft !== null ? (
						<Input
							aria-label={`Rename ${group.name}`}
							ref={focusAndSelect}
							value={nameDraft}
							onChange={(event) => setNameDraft(event.target.value)}
							onBlur={() => finishRename(true)}
							onKeyDown={(event) => {
								if (event.key === "Enter" || event.key === "Escape")
									finishRename(event.key === "Enter");
							}}
							className="h-7 text-sm font-semibold"
						/>
					) : (
						<span
							className="min-w-0 flex-1 truncate text-sm font-semibold"
							title={group.name}
						>
							{group.name}
						</span>
					)}
					<DropdownMenu>
						<DropdownMenuTrigger
							render={
								<Button
									variant="ghost"
									size="icon-xs"
									aria-label={`${group.name} actions`}
								/>
							}
						>
							<Ellipsis />
						</DropdownMenuTrigger>
						<DropdownMenuContent>
							<DropdownMenuItem
								onClick={() => {
									renaming.current = true;
									setNameDraft(group.name);
								}}
							>
								Rename Group
							</DropdownMenuItem>
							<DropdownMenuItem
								onClick={() => onSetGroupHidden(group.id, !group.isHidden)}
							>
								{group.isHidden ? "Unhide Group" : "Hide Group"}
							</DropdownMenuItem>
							<DropdownMenuItem
								variant="destructive"
								disabled={amountLocked}
								onClick={() => setDeleteOpen(true)}
							>
								Delete Group
							</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>
				</div>
				{[group.assigned, group.activity, group.available].map(
					(amount, index) => (
						<span
							key={["assigned", "activity", "available"][index]}
							className={cn(
								"text-right text-sm whitespace-nowrap tabular-nums",
								index === 1 ? "text-muted-foreground" : "font-medium",
							)}
						>
							{formatAmount(amount, currency)}
						</span>
					),
				)}
			</div>
			{!isCollapsed && (
				<div className="py-0.5">
					<SortableContext
						items={categoryIds}
						strategy={verticalListSortingStrategy}
					>
						{group.categories.map((category) => (
							<CategoryRow
								key={category.id}
								category={category}
								currency={currency}
								isSelected={selectedCategoryIds.has(category.id)}
								dragDisabled={dragDisabled}
								readOnly={readOnly}
								assignmentPending={assignmentPending}
								onSelect={onSelectCategory}
								onToggleCheckbox={onToggleCategorySelection}
								onRename={onRenameCategory}
								onAssign={onAssign}
								onMove={onMove}
								onError={onError}
							/>
						))}
					</SortableContext>
					{newCategoryName !== null ? (
						<div className="px-2 py-1">
							<Input
								ref={focusAndSelect}
								value={newCategoryName}
								onChange={(event) => setNewCategoryName(event.target.value)}
								onBlur={() => finishAdd(true)}
								onKeyDown={(event) => {
									if (event.key === "Enter" || event.key === "Escape")
										finishAdd(event.key === "Enter");
								}}
								placeholder="Category name"
								className="h-7 text-sm"
							/>
						</div>
					) : (
						<Button
							variant="ghost"
							size="sm"
							className="mt-0.5 h-7 w-full justify-start text-xs text-muted-foreground"
							onClick={() => {
								adding.current = true;
								setNewCategoryName("");
							}}
						>
							<Plus />
							Add Category
						</Button>
					)}
				</div>
			)}
			<Dialog
				open={!amountLocked && deleteOpen}
				onOpenChange={(next) => {
					if (!deleting) setDeleteOpen(next);
				}}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Delete “{group.name}”?</DialogTitle>
						<DialogDescription>
							This permanently deletes the group and all its categories,
							including hidden categories.
						</DialogDescription>
					</DialogHeader>
					<DialogFooter>
						<Button
							variant="outline"
							disabled={deleting}
							onClick={() => setDeleteOpen(false)}
						>
							Cancel
						</Button>
						<Button
							variant="destructive"
							disabled={amountLocked || deleting}
							onClick={async () => {
								setDeleting(true);
								try {
									await onDeleteGroup(group.id);
								} finally {
									setDeleteOpen(false);
									setDeleting(false);
								}
							}}
						>
							Delete Group
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}

function focusAndSelect(input: HTMLInputElement | null) {
	input?.focus();
	input?.select();
}

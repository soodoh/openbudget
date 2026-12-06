import {
	closestCenter,
	DndContext,
	type DragEndEvent,
	DragOverlay,
	type DragStartEvent,
} from "@dnd-kit/core";
import {
	arrayMove,
	SortableContext,
	verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { ChevronDown, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { GridCategory, GridData, GridGroup } from "@/lib/contracts/budget";
import {
	BUILT_IN_FOCUSED_VIEW_LABELS,
	BUILT_IN_FOCUSED_VIEWS,
} from "@/lib/contracts/common";
import type {
	FocusedViewSelection,
	SavedFocusedView,
} from "@/lib/contracts/focused-views";
import { useAmountEditsLocked, useFormatAmount } from "@/lib/hide-amounts";
import {
	useCreateCategory,
	useCreateCategoryGroup,
	useDeleteCategoryGroup,
	useMoveCategory,
	useRenameCategory,
	useRenameCategoryGroup,
	useReorderCategories,
	useReorderGroups,
	useSetCategoryGroupHidden,
	useSetCategoryHidden,
} from "@/lib/hooks/use-categories";
import { CategoryGroupRow } from "./category-group-row";
import { FocusedViewManager } from "./focused-view-manager";
import { GridHeader } from "./grid-header";

// Leave the existing display filters unchanged outside Zero-Based Mode.
const legacyGridFilters = [
	"all",
	"underfunded",
	"overspent",
	"money_available",
] as const;

interface BudgetGridProps {
	gridData: GridData;
	visibleGroups: GridGroup[];
	filtered: boolean;
	isZeroBased: boolean;
	view: FocusedViewSelection;
	savedViews?: SavedFocusedView[];
	onViewChange: (view: FocusedViewSelection) => void;
	search: string;
	onSearchChange: (search: string) => void;
	budgetId: string;
	readOnly: boolean;
	selectedCategoryIds: ReadonlySet<string>;
	assignmentPending: boolean;
	canUndo: boolean;
	canRedo: boolean;
	onReplay: (direction: "undo" | "redo") => void;
	onSelectCategory: (id: string) => void;
	onToggleCategorySelection: (id: string) => void;
	onToggleGroupSelection: (ids: string[]) => void;
	onRemoveSelection: (ids: string[]) => void;
	onAssign: (category: GridCategory, amount: number) => void;
	onMove: (category: GridCategory) => void;
	onError: (error: Error) => void;
}

export function BudgetGrid({
	gridData,
	visibleGroups,
	filtered,
	isZeroBased,
	view,
	savedViews,
	onViewChange,
	search,
	onSearchChange,
	budgetId,
	readOnly,
	selectedCategoryIds,
	assignmentPending,
	canUndo,
	canRedo,
	onReplay,
	onSelectCategory,
	onToggleCategorySelection,
	onToggleGroupSelection,
	onRemoveSelection,
	onAssign,
	onMove,
	onError,
}: BudgetGridProps) {
	const amountLocked = useAmountEditsLocked(readOnly);
	const formatAmount = useFormatAmount();
	const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
		new Set(),
	);
	const [newGroupName, setNewGroupName] = useState<string | null>(null);
	const [activeCategory, setActiveCategory] = useState<GridCategory | null>(
		null,
	);
	const addingGroup = useRef(false);
	const createGroup = useCreateCategoryGroup(budgetId);
	const reorderGroups = useReorderGroups(budgetId);
	const reorderCategories = useReorderCategories(budgetId);
	const moveCategory = useMoveCategory(budgetId);
	const renameCategory = useRenameCategory(budgetId);
	const renameGroup = useRenameCategoryGroup(budgetId);
	const createCategory = useCreateCategory(budgetId);
	const setGroupHidden = useSetCategoryGroupHidden(budgetId);
	const setCategoryHidden = useSetCategoryHidden(budgetId);
	const deleteGroup = useDeleteCategoryGroup(budgetId);
	const viewOptions = isZeroBased ? BUILT_IN_FOCUSED_VIEWS : legacyGridFilters;
	const showHiddenCategories = !isZeroBased || view === "all";
	const hiddenGroups = gridData.groups.filter((group) => group.isHidden);
	const hiddenCategories = gridData.groups
		.filter((group) => !group.isHidden)
		.flatMap((group) =>
			group.categories.filter((category) => category.isHidden),
		);
	const hiddenCount =
		hiddenCategories.length +
		hiddenGroups.reduce((sum, group) => sum + group.categories.length, 0);
	const allCollapsed =
		visibleGroups.length > 0 &&
		visibleGroups.every((group) => collapsedGroups.has(group.id));

	function toggleCollapse(groupId: string) {
		setCollapsedGroups((previous) => {
			const next = new Set(previous);
			if (next.has(groupId)) next.delete(groupId);
			else next.add(groupId);
			return next;
		});
	}

	function toggleAllGroups() {
		setCollapsedGroups((previous) => {
			const next = new Set(previous);
			for (const group of visibleGroups) {
				if (allCollapsed) next.delete(group.id);
				else next.add(group.id);
			}
			return next;
		});
	}

	function handleDragStart({ active }: DragStartEvent) {
		if (filtered) return;
		setActiveCategory(
			gridData.groups
				.flatMap((group) => group.categories)
				.find((category) => category.id === active.id) ?? null,
		);
	}

	function handleDragEnd({ active, over }: DragEndEvent) {
		setActiveCategory(null);
		if (filtered || !over || active.id === over.id) return;
		const activeId = String(active.id);
		const overId = String(over.id);
		// Reorder against the full server order, including hidden entries not in the sortable list.
		const groupIds = gridData.groups.map((group) => group.id);
		if (groupIds.includes(activeId) && groupIds.includes(overId)) {
			void reorderGroups
				.mutateAsync(
					arrayMove(
						groupIds,
						groupIds.indexOf(activeId),
						groupIds.indexOf(overId),
					),
				)
				.catch(onError);
			return;
		}
		const fromGroup = gridData.groups.find((group) =>
			group.categories.some((category) => category.id === activeId),
		);
		const toGroup = gridData.groups.find(
			(group) =>
				group.id === overId ||
				group.categories.some((category) => category.id === overId),
		);
		if (!fromGroup || !toGroup) return;
		const categoryIds = toGroup.categories.map((category) => category.id);
		const targetIndex = categoryIds.indexOf(overId);
		if (fromGroup.id === toGroup.id) {
			void reorderCategories
				.mutateAsync({
					groupId: toGroup.id,
					orderedIds: arrayMove(
						categoryIds,
						categoryIds.indexOf(activeId),
						targetIndex >= 0 ? targetIndex : categoryIds.length - 1,
					),
				})
				.catch(onError);
		} else {
			void moveCategory
				.mutateAsync({
					categoryId: activeId,
					targetGroupId: toGroup.id,
					sortOrder: targetIndex >= 0 ? targetIndex : categoryIds.length,
				})
				.catch(onError);
		}
	}

	function finishAddGroup(save: boolean) {
		if (!addingGroup.current) return;
		addingGroup.current = false;
		const name = newGroupName?.trim();
		if (save && name) void createGroup.mutateAsync({ name }).catch(onError);
		setNewGroupName(null);
	}

	function removeGroupSelection(groupId: string) {
		onRemoveSelection(
			gridData.groups
				.find((group) => group.id === groupId)
				?.categories.map((category) => category.id) ?? [],
		);
	}

	function setGroupVisibility(groupId: string, isHidden: boolean) {
		void setGroupHidden
			.mutateAsync({ groupId, isHidden })
			.then(() => {
				if (isHidden) removeGroupSelection(groupId);
			})
			.catch(onError);
	}

	return (
		<div className="space-y-3">
			<div className="flex flex-wrap items-center gap-2">
				<fieldset
					className="flex flex-wrap gap-1"
					aria-label={isZeroBased ? "Focused Views" : "Budget views"}
				>
					{viewOptions.map((item) => (
						<Button
							key={item}
							variant={view === item ? "secondary" : "outline"}
							size="sm"
							className="rounded-full"
							aria-pressed={view === item}
							onClick={() => onViewChange(item)}
						>
							{BUILT_IN_FOCUSED_VIEW_LABELS[item]}
						</Button>
					))}
					{isZeroBased &&
						savedViews?.map(({ id, name }) => {
							const active =
								typeof view !== "string" && view.savedViewId === id;
							return (
								<Button
									key={id}
									variant={active ? "secondary" : "outline"}
									size="sm"
									className="rounded-full"
									aria-pressed={active}
									onClick={() => onViewChange({ savedViewId: id })}
								>
									{name}
								</Button>
							);
						})}
					{isZeroBased && !readOnly && (
						<FocusedViewManager
							budgetId={budgetId}
							groups={gridData.groups}
							views={savedViews}
							onDelete={(id) => {
								if (typeof view !== "string" && view.savedViewId === id) {
									onViewChange("all");
								}
							}}
						/>
					)}
				</fieldset>
				<Input
					type="search"
					className="min-w-28 flex-1"
					aria-label="Search categories"
					placeholder="Search categories"
					value={search}
					onChange={(event) => onSearchChange(event.target.value)}
				/>
				<Button
					variant="ghost"
					size="sm"
					disabled={!visibleGroups.length}
					onClick={toggleAllGroups}
				>
					{allCollapsed ? "Expand All" : "Collapse All"}
				</Button>
				<Button
					variant="outline"
					size="sm"
					disabled={amountLocked || !canUndo}
					onClick={() => onReplay("undo")}
				>
					Undo
				</Button>
				<Button
					variant="outline"
					size="sm"
					disabled={amountLocked || !canRedo}
					onClick={() => onReplay("redo")}
				>
					Redo
				</Button>
			</div>
			<section
				className="max-h-[65dvh] overflow-auto overscroll-contain rounded-md border"
				aria-label="Budget grid"
			>
				<div className="min-w-[480px]">
					<GridHeader />
					<DndContext
						collisionDetection={closestCenter}
						onDragStart={handleDragStart}
						onDragEnd={handleDragEnd}
						onDragCancel={() => setActiveCategory(null)}
					>
						<SortableContext
							items={visibleGroups.map((group) => group.id)}
							strategy={verticalListSortingStrategy}
						>
							<div className="space-y-2 py-2">
								{visibleGroups.map((group) => (
									<CategoryGroupRow
										key={group.id}
										group={group}
										currency={gridData.currency}
										isCollapsed={collapsedGroups.has(group.id)}
										dragDisabled={filtered}
										readOnly={readOnly}
										assignmentPending={assignmentPending}
										selectedCategoryIds={selectedCategoryIds}
										onToggleCollapse={toggleCollapse}
										onRenameGroup={(groupId, name) =>
											void renameGroup
												.mutateAsync({ groupId, name })
												.catch(onError)
										}
										onSetGroupHidden={setGroupVisibility}
										onDeleteGroup={async (id) => {
											await deleteGroup
												.mutateAsync(id)
												.then(() => removeGroupSelection(id))
												.catch(onError);
										}}
										onAddCategory={(groupId, name) =>
											void createCategory
												.mutateAsync({ groupId, name })
												.catch(onError)
										}
										onToggleGroupSelection={onToggleGroupSelection}
										onSelectCategory={onSelectCategory}
										onToggleCategorySelection={onToggleCategorySelection}
										onRenameCategory={(categoryId, name) =>
											void renameCategory
												.mutateAsync({ categoryId, name })
												.catch(onError)
										}
										onAssign={onAssign}
										onMove={onMove}
										onError={onError}
									/>
								))}
								{!visibleGroups.length && (
									<p className="px-3 py-2 text-sm text-muted-foreground">
										{filtered
											? isZeroBased && view !== "all"
												? "No categories match this Focused View."
												: "No categories match your filters."
											: "No visible category groups."}
									</p>
								)}
								{!filtered &&
									(newGroupName !== null ? (
										<div className="px-2">
											<Input
												ref={focusInput}
												value={newGroupName}
												onChange={(event) =>
													setNewGroupName(event.target.value)
												}
												onBlur={() => finishAddGroup(true)}
												onKeyDown={(event) => {
													if (event.key === "Enter" || event.key === "Escape")
														finishAddGroup(event.key === "Enter");
												}}
												placeholder="Group name"
											/>
										</div>
									) : (
										<Button
											variant="ghost"
											size="sm"
											onClick={() => {
												addingGroup.current = true;
												setNewGroupName("");
											}}
										>
											<Plus />
											Add Group
										</Button>
									))}
							</div>
						</SortableContext>
						<DragOverlay>
							{activeCategory && !filtered && (
								<div className="flex justify-between rounded-md border bg-background px-3 py-2 text-sm shadow-lg">
									<span>{activeCategory.name}</span>
									<span>
										{formatAmount(activeCategory.available, gridData.currency)}
									</span>
								</div>
							)}
						</DragOverlay>
					</DndContext>
				</div>
			</section>
			{showHiddenCategories &&
				(hiddenCategories.length > 0 || hiddenGroups.length > 0) && (
					<details className="group rounded-md border p-3 text-sm">
						<summary className="flex cursor-pointer list-none items-center gap-2 font-medium">
							<ChevronDown className="size-4 group-open:rotate-180" />
							Hidden Categories ({hiddenCount})
						</summary>
						<ul className="mt-2 space-y-1">
							{hiddenGroups.map((group) => (
								<li
									key={group.id}
									className="flex items-center justify-between gap-2"
								>
									<span>
										{group.name}{" "}
										<span className="text-muted-foreground">(group)</span>
									</span>
									<Button
										variant="outline"
										size="xs"
										aria-label={`Restore ${group.name}`}
										disabled={setGroupHidden.isPending}
										onClick={() => setGroupVisibility(group.id, false)}
									>
										Restore
									</Button>
								</li>
							))}
							{hiddenCategories.map((category) => (
								<li
									key={category.id}
									className="flex items-center justify-between gap-2"
								>
									<Button
										variant="ghost"
										size="sm"
										aria-pressed={selectedCategoryIds.has(category.id)}
										onClick={() => onSelectCategory(category.id)}
									>
										{category.name}
									</Button>
									<Button
										variant="outline"
										size="xs"
										aria-label={`Restore ${category.name}`}
										disabled={setCategoryHidden.isPending}
										onClick={() =>
											void setCategoryHidden
												.mutateAsync({
													categoryId: category.id,
													isHidden: false,
												})
												.catch(onError)
										}
									>
										Restore
									</Button>
								</li>
							))}
						</ul>
					</details>
				)}
		</div>
	);
}

function focusInput(input: HTMLInputElement | null) {
	input?.focus();
}

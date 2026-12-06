import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import type { GridCategory, GridData } from "@/lib/contracts/budget";
import type { BudgetMode } from "@/lib/contracts/common";
import type { AutoAssignApplyInput } from "@/lib/contracts/planning";
import { useAmountEditsLocked, useFormatAmount } from "@/lib/hide-amounts";
import {
	useDeleteCategory,
	useSetCategoryHidden,
	useUpdateCategoryNotes,
} from "@/lib/hooks/use-categories";
import { AssignPopover } from "./assign-popover";
import { AutoAssign } from "./auto-assign";
import { CategoryActivity } from "./category-activity";
import { formatMonth } from "./month-navigator";
import { CategoryMoveHistory } from "./recent-moves";
import { TargetEditor } from "./target-editor";
import { TargetsSummaryCard } from "./targets-summary-card";

interface CategoryInspectorProps {
	budgetId: string;
	gridData: GridData;
	readOnly: boolean;
	mode: BudgetMode | undefined;
	selectedCategories: GridCategory[];
	scopedCategories?: GridCategory[];
	assignmentPending: boolean;
	onAssign: (category: GridCategory, amount: number) => Promise<boolean>;
	onAutoAssign: (input: AutoAssignApplyInput) => Promise<boolean>;
	onRemoveSelection: (ids: string[]) => void;
	onClearSelection: () => void;
	onMove: (category: GridCategory) => void;
	onError: (error: Error) => void;
}

function Total({
	label,
	value,
	currency,
}: {
	label: React.ReactNode;
	value: number;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	return (
		<div className="flex items-center justify-between gap-2">
			<dt className="text-muted-foreground">{label}</dt>
			<dd className="shrink-0 font-medium tabular-nums">
				{formatAmount(value, currency)}
			</dd>
		</div>
	);
}

export function CategoryInspector({
	budgetId,
	gridData,
	readOnly,
	mode,
	selectedCategories,
	scopedCategories,
	assignmentPending,
	onAssign,
	onAutoAssign,
	onRemoveSelection,
	onClearSelection,
	onMove,
	onError,
}: CategoryInspectorProps) {
	const formatAmount = useFormatAmount();
	const amountLocked = useAmountEditsLocked(readOnly);
	const { currency, month, targetsSummary } = gridData;
	const category =
		selectedCategories.length === 1 ? selectedCategories[0] : undefined;
	const hasSelection = selectedCategories.length > 0;
	const scope = hasSelection ? selectedCategories : scopedCategories;
	const categoryIds = scope?.map(({ id }) => id);
	const summary =
		scope?.reduce(
			(totals, row) => ({
				leftoverFromLastMonth:
					totals.leftoverFromLastMonth +
					row.available -
					row.assigned -
					row.activity,
				totalAssigned: totals.totalAssigned + row.assigned,
				totalActivity: totals.totalActivity + row.activity,
				totalAvailable: totals.totalAvailable + row.available,
				totalUnderfunded: totals.totalUnderfunded + row.plan.needed,
			}),
			{
				leftoverFromLastMonth: 0,
				totalAssigned: 0,
				totalActivity: 0,
				totalAvailable: 0,
				totalUnderfunded: 0,
			},
		) ?? gridData.summary;

	return (
		<section aria-label="Budget inspector" className="space-y-4 text-sm">
			<header className="flex items-start justify-between gap-1.5">
				<div className="min-w-0">
					<h3 className="break-words text-base font-semibold">
						{category?.name ??
							(hasSelection
								? `${selectedCategories.length} Categories Selected`
								: scopedCategories
									? "Focused View Summary"
									: "Month Summary")}
					</h3>
					<p className="text-xs text-muted-foreground">{formatMonth(month)}</p>
				</div>
				{hasSelection && (
					<Button
						className="shrink-0"
						variant="ghost"
						size="xs"
						onClick={onClearSelection}
					>
						Clear selection
					</Button>
				)}
			</header>
			<dl className="space-y-2">
				{!hasSelection ? (
					<>
						<Total
							label="Left Over from Last Month"
							value={summary.leftoverFromLastMonth}
							currency={currency}
						/>
						<Total
							label={`Assigned in ${formatMonth(month, false)}`}
							value={summary.totalAssigned}
							currency={currency}
						/>
						<Total
							label="Activity"
							value={summary.totalActivity}
							currency={currency}
						/>
						<Total
							label="Total Available"
							value={summary.totalAvailable}
							currency={currency}
						/>
						<Total
							label="Total Underfunded"
							value={summary.totalUnderfunded}
							currency={currency}
						/>
					</>
				) : (
					<>
						<Total
							label="Assigned"
							value={summary.totalAssigned}
							currency={currency}
						/>
						<Total
							label={
								category ? (
									<CategoryActivity
										key={`${month}:${category.id}`}
										category={category}
										budgetId={budgetId}
										month={month}
										currency={currency}
									/>
								) : (
									"Activity"
								)
							}
							value={summary.totalActivity}
							currency={currency}
						/>
						<Total
							label="Available"
							value={summary.totalAvailable}
							currency={currency}
						/>
						{!category && (
							<Total
								label="Underfunded"
								value={summary.totalUnderfunded}
								currency={currency}
							/>
						)}
					</>
				)}
			</dl>
			<Separator />
			{!scope && targetsSummary ? (
				<TargetsSummaryCard
					budgetId={budgetId}
					summary={targetsSummary}
					currency={currency}
					readOnly={amountLocked}
					onError={onError}
				/>
			) : null}
			{category && (
				<>
					{!amountLocked && (
						<div className="flex flex-wrap gap-2">
							<AssignPopover
								categoryId={category.id}
								currency={currency}
								currentAssigned={category.assigned}
								pending={assignmentPending}
								onAssign={(amount) => onAssign(category, amount)}
							/>
							<Button
								variant="outline"
								size="sm"
								disabled={assignmentPending}
								onClick={() => onMove(category)}
							>
								Move Money
							</Button>
						</div>
					)}
					{category.plan.cardPayment ? (
						<section aria-label="Credit Card Payment" className="space-y-2">
							<dl className="space-y-2">
								<Total
									label="Card Debt"
									value={category.plan.cardPayment.debt}
									currency={currency}
								/>
								<Total
									label="Available for Payment"
									value={category.available}
									currency={currency}
								/>
							</dl>
							{category.plan.needed > 0 ? (
								<p
									role="status"
									className="rounded-md bg-amber-100 px-2 py-1 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-300"
								>
									Credit Card Payment Underfunded ·{" "}
									{formatAmount(category.plan.needed, currency)} more needed
								</p>
							) : null}
						</section>
					) : null}
					{mode === "zero_based" && (
						<TargetEditor
							key={`target:${category.id}`}
							categoryId={category.id}
							budgetId={budgetId}
							target={category.plan.target}
							progress={category.plan.targetProgress}
							targetSnoozed={category.plan.targetSnoozed}
							canSnooze={category.linkedAccountId === null}
							cardPayment={category.plan.cardPayment !== undefined}
							funding={{
								month,
								assigned: category.assigned,
								activity: category.activity,
								available: category.available,
							}}
							readOnly={readOnly}
							currency={currency}
							onError={onError}
						/>
					)}
					<CategoryNotes
						key={`notes:${category.id}`}
						category={category}
						budgetId={budgetId}
						onError={onError}
					/>
					<Separator />
				</>
			)}
			{mode === "zero_based" && (
				<AutoAssign
					key={JSON.stringify([month, categoryIds, hasSelection])}
					budgetId={budgetId}
					month={month}
					categoryIds={categoryIds}
					limitToReadyToAssign={!hasSelection && scopedCategories !== undefined}
					currency={currency}
					readOnly={readOnly}
					pending={assignmentPending}
					onApply={onAutoAssign}
					onError={onError}
				/>
			)}
			{category && (
				<>
					<Separator />
					<CategoryActions
						key={`actions:${category.id}`}
						amountLocked={amountLocked}
						budgetId={budgetId}
						category={category}
						categories={gridData.groups.flatMap((group) => group.categories)}
						onRemoveSelection={onRemoveSelection}
						onError={onError}
					/>
					{mode === "zero_based" && (
						<>
							<Separator />
							<CategoryMoveHistory
								budgetId={budgetId}
								categoryId={category.id}
								currency={currency}
							/>
						</>
					)}
				</>
			)}
		</section>
	);
}

function CategoryNotes({
	category,
	budgetId,
	onError,
}: {
	category: GridCategory;
	budgetId: string;
	onError: (error: Error) => void;
}) {
	const notes = category.notes ?? "";
	const [draft, setDraft] = useState(notes);
	const nextNotes = draft.trim();
	const updateNotes = useUpdateCategoryNotes(budgetId);
	useEffect(() => setDraft(notes), [notes]);
	return (
		<form
			className="space-y-2"
			onSubmit={(event) => {
				event.preventDefault();
				if (nextNotes !== notes && !updateNotes.isPending)
					void updateNotes
						.mutateAsync({
							categoryId: category.id,
							notes: nextNotes || null,
						})
						.catch(onError);
			}}
		>
			<label className="block space-y-1">
				<span className="font-medium">Category Notes</span>
				<textarea
					value={draft}
					onChange={(event) => setDraft(event.target.value)}
					disabled={updateNotes.isPending}
					rows={3}
					className="w-full resize-y rounded-lg border border-input bg-background p-2 text-sm"
				/>
			</label>
			<Button
				type="submit"
				variant="outline"
				size="sm"
				disabled={nextNotes === notes || updateNotes.isPending}
			>
				Save Notes
			</Button>
		</form>
	);
}

function CategoryActions({
	budgetId,
	category,
	categories,
	amountLocked,
	onRemoveSelection,
	onError,
}: {
	budgetId: string;
	category: GridCategory;
	categories: GridCategory[];
	amountLocked: boolean;
	onRemoveSelection: (ids: string[]) => void;
	onError: (error: Error) => void;
}) {
	const [deleteOpen, setDeleteOpen] = useState(false);
	const [reassignTo, setReassignTo] = useState("");
	if (amountLocked && deleteOpen) setDeleteOpen(false);
	const setHidden = useSetCategoryHidden(budgetId);
	const deleteCategory = useDeleteCategory(budgetId);
	return (
		<div className="flex flex-wrap gap-2">
			<Button
				variant="outline"
				size="sm"
				disabled={setHidden.isPending || deleteCategory.isPending}
				onClick={() => {
					void setHidden
						.mutateAsync({
							categoryId: category.id,
							isHidden: !category.isHidden,
						})
						.then(() => {
							if (!category.isHidden) onRemoveSelection([category.id]);
						})
						.catch(onError);
				}}
			>
				{category.isHidden ? "Unhide Category" : "Hide Category"}
			</Button>
			<Button
				variant="destructive"
				size="sm"
				disabled={
					amountLocked || setHidden.isPending || deleteCategory.isPending
				}
				onClick={() => {
					setReassignTo("");
					setDeleteOpen(true);
				}}
			>
				Delete Category
			</Button>
			<Dialog
				open={!amountLocked && deleteOpen}
				onOpenChange={(open) => {
					if (!deleteCategory.isPending) setDeleteOpen(open);
				}}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>Delete “{category.name}”?</DialogTitle>
						<DialogDescription>
							Delete this category permanently. Transactions will be
							uncategorized unless you choose another category.
						</DialogDescription>
					</DialogHeader>
					<label className="block space-y-1 text-sm">
						<span>Reassign transactions to…</span>
						<select
							aria-label="Reassign transactions to…"
							value={reassignTo}
							onChange={(event) => setReassignTo(event.target.value)}
							disabled={deleteCategory.isPending}
							className="h-8 w-full rounded-lg border border-input bg-background px-2 text-sm"
						>
							<option value="">Leave uncategorized</option>
							{categories
								.filter((other) => other.id !== category.id)
								.map((other) => (
									<option key={other.id} value={other.id}>
										{other.name}
									</option>
								))}
						</select>
					</label>
					<DialogFooter>
						<Button
							variant="outline"
							disabled={deleteCategory.isPending}
							onClick={() => setDeleteOpen(false)}
						>
							Cancel
						</Button>
						<Button
							variant="destructive"
							disabled={amountLocked || deleteCategory.isPending}
							onClick={async () => {
								try {
									await deleteCategory.mutateAsync(
										reassignTo
											? {
													categoryId: category.id,
													reassignToCategoryId: reassignTo,
												}
											: category.id,
									);
									onRemoveSelection([category.id]);
								} catch (error) {
									onError(
										error instanceof Error ? error : new Error(String(error)),
									);
								} finally {
									setDeleteOpen(false);
								}
							}}
						>
							Delete Category
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}

import { X } from "lucide-react";
import { useCallback, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import {
	Sheet,
	SheetClose,
	SheetContent,
	SheetHeader,
	SheetTitle,
	SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import type { GridCategory } from "@/lib/contracts/budget";
import type {
	BudgetMode,
	BuiltInFocusedView,
	Month,
} from "@/lib/contracts/common";
import type { FocusedViewSelection } from "@/lib/contracts/focused-views";
import { useAmountEditsLocked } from "@/lib/hide-amounts";
import { useBudgetGrid } from "@/lib/hooks/use-budget-grid";
import { useFocusedViews } from "@/lib/hooks/use-focused-views";
import { BudgetError } from "./budget-error";
import { BudgetGrid } from "./budget-grid";
import { CategoryInspector } from "./category-inspector";
import { filterBudgetGrid } from "./focused-views";
import { ForecastBudgetView } from "./forecast-budget-view";
import { getCurrentMonth, MonthNavigator } from "./month-navigator";
import { MoveMoneyDialog, type MoveMoneyPreset } from "./move-money-dialog";
import { ReadyToAssign } from "./ready-to-assign";
import { RecentMovesDrawer } from "./recent-moves";
import { useAssignmentHistory } from "./use-assignment-history";

const desktopQuery = "(min-width: 64rem)";
function subscribeToDesktop(listener: () => void) {
	const media = window.matchMedia(desktopQuery);
	media.addEventListener("change", listener);
	return () => media.removeEventListener("change", listener);
}
function getDesktop() {
	return window.matchMedia(desktopQuery).matches;
}
function getServerDesktop() {
	return false;
}

export function BudgetView({
	budgetId,
	readOnly,
	mode,
	initialMonth,
	currency,
}: {
	budgetId: string;
	readOnly: boolean;
	mode: BudgetMode | undefined;
	initialMonth?: Month;
	currency?: string;
}) {
	if (mode === undefined) {
		return (
			<div className="space-y-4">
				<Skeleton className="h-16 w-full" />
				<Skeleton className="h-64 w-full" />
			</div>
		);
	}
	if (mode === "forecast") {
		return (
			<ForecastBudgetView
				budgetId={budgetId}
				readOnly={readOnly}
				initialMonth={initialMonth}
				currency={currency}
			/>
		);
	}
	return (
		<ZeroBasedBudgetView
			budgetId={budgetId}
			readOnly={readOnly}
			mode={mode}
			initialMonth={initialMonth}
		/>
	);
}

function ZeroBasedBudgetView({
	budgetId,
	readOnly,
	mode,
	initialMonth,
}: {
	budgetId: string;
	readOnly: boolean;
	mode: BudgetMode;
	initialMonth?: Month;
}) {
	const isZeroBased = mode === "zero_based";
	const amountLocked = useAmountEditsLocked(readOnly);
	const [month, setMonth] = useState(() => initialMonth ?? getCurrentMonth());
	const [view, setView] = useState<FocusedViewSelection>("all");
	const [search, setSearch] = useState("");
	const [selection, setSelection] = useState<Set<string>>(new Set());
	const [inspectorOpen, setInspectorOpen] = useState(false);
	const [movePreset, setMovePreset] = useState<MoveMoneyPreset | null>(null);
	if (amountLocked && movePreset !== null) setMovePreset(null);
	const [error, setError] = useState<string | null>(null);
	const showError = useCallback(
		(failure: Error) => setError(failure.message),
		[],
	);
	const isDesktop = useSyncExternalStore(
		subscribeToDesktop,
		getDesktop,
		getServerDesktop,
	);
	const sheetOpen = inspectorOpen && !isDesktop;
	const history = useAssignmentHistory(budgetId, month, showError);
	const {
		data,
		isPending,
		error: loadError,
		refetch,
	} = useBudgetGrid(budgetId, month);

	const focusedViews = useFocusedViews(budgetId, isZeroBased);
	const savedViews = focusedViews.data;
	let gridView: BuiltInFocusedView | ReadonlySet<string>;
	if (typeof view === "string") {
		gridView = view;
	} else {
		const saved = savedViews?.find(({ id }) => id === view.savedViewId);
		// A deleted view is different from a saved view with zero Categories.
		if (!saved && focusedViews.isSuccess) {
			setView("all");
			setSelection(new Set());
		}
		gridView = new Set(saved?.categoryIds);
	}
	const filteredGrid = data && filterBudgetGrid(data.groups, gridView, search);
	const scopedCategories =
		isZeroBased && view !== "all"
			? filteredGrid?.visibleGroups.flatMap((group) => group.categories)
			: undefined;
	const selectedCategories = (
		scopedCategories ??
		data?.groups.flatMap((group) => group.categories) ??
		[]
	).filter((category) => selection.has(category.id));
	// Drop checks when a row leaves the scope, including after a month change or an edit.
	if (scopedCategories && selectedCategories.length !== selection.size) {
		setSelection(new Set(selectedCategories.map(({ id }) => id)));
	}

	function removeSelection(ids: string[]) {
		setSelection((previous) => {
			const next = new Set(previous);
			for (const id of ids) next.delete(id);
			return next;
		});
	}

	function selectCategory(id: string) {
		if (selection.has(id)) removeSelection([id]);
		else {
			setSelection(new Set([id]));
			if (!isDesktop) setInspectorOpen(true);
		}
	}

	function toggleGroupSelection(ids: string[]) {
		if (!ids.length) return;
		if (ids.every((id) => selection.has(id))) removeSelection(ids);
		else {
			setSelection((previous) => new Set([...previous, ...ids]));
			if (!isDesktop) setInspectorOpen(true);
		}
	}

	function moveCategoryMoney(category: GridCategory) {
		setInspectorOpen(false);
		setMovePreset(
			category.available < 0
				? {
						presetTarget: category.id,
						presetAmount: -category.available,
						filterSource: true,
					}
				: category.available > 0
					? { presetSource: category.id }
					: { presetTarget: category.id },
		);
	}

	const inspector = data && (
		<CategoryInspector
			budgetId={budgetId}
			gridData={data}
			readOnly={readOnly}
			mode={mode}
			assignmentPending={history.pending}
			selectedCategories={selectedCategories}
			scopedCategories={scopedCategories}
			onAssign={history.editAssignment}
			onAutoAssign={history.confirmAutoAssign}
			onRemoveSelection={removeSelection}
			onClearSelection={() => setSelection(new Set())}
			onMove={moveCategoryMoney}
			onError={showError}
		/>
	);
	const alert = error && (
		<BudgetError message={error} onDismiss={() => setError(null)} />
	);

	return (
		<div className="flex items-start gap-4">
			<div className="min-w-0 flex-1 space-y-4">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<MonthNavigator
						month={month}
						onMonthChange={(next) => {
							setMonth(next);
							setMovePreset(null);
							setError(null);
						}}
					/>
					<Sheet open={sheetOpen} onOpenChange={setInspectorOpen}>
						<SheetTrigger
							render={
								<Button
									variant="outline"
									size="sm"
									className="lg:hidden"
									disabled={!data}
								>
									Inspector
								</Button>
							}
						/>
						<SheetContent
							side="bottom"
							className="max-h-[85dvh] overflow-auto"
							showCloseButton={false}
						>
							<SheetHeader className="sticky top-0 z-10 flex-row items-center justify-between border-b bg-background">
								<SheetTitle>Inspector</SheetTitle>
								<SheetClose
									render={
										<Button variant="ghost" size="icon-sm" aria-label="Close" />
									}
								>
									<X />
								</SheetClose>
							</SheetHeader>
							<div className="space-y-3 px-4 pb-4">
								{alert}
								{sheetOpen && inspector}
							</div>
						</SheetContent>
					</Sheet>
					{isZeroBased && data && (
						<RecentMovesDrawer budgetId={budgetId} currency={data.currency} />
					)}
				</div>
				{!sheetOpen && alert}
				{isZeroBased && focusedViews.isError && (
					<div className="flex items-center gap-2 text-sm">
						<p role="alert">Saved Focused Views could not be loaded.</p>
						<Button
							size="xs"
							variant="outline"
							onClick={() => void focusedViews.refetch()}
							disabled={focusedViews.isFetching}
						>
							Retry saved Focused Views
						</Button>
					</div>
				)}
				{data && filteredGrid ? (
					<>
						<ReadyToAssign
							amount={data.readyToAssign}
							currency={data.currency}
							breakdown={data.readyToAssignBreakdown}
							readOnly={readOnly}
							onCoverOverspending={() =>
								setMovePreset({
									presetTarget: null,
									presetAmount: -data.readyToAssign,
									filterSource: true,
								})
							}
						/>
						<BudgetGrid
							gridData={data}
							{...filteredGrid}
							isZeroBased={isZeroBased}
							view={view}
							savedViews={savedViews}
							onViewChange={setView}
							search={search}
							onSearchChange={setSearch}
							budgetId={budgetId}
							readOnly={readOnly}
							selectedCategoryIds={selection}
							assignmentPending={history.pending}
							canRedo={history.canRedo}
							canUndo={history.canUndo}
							onReplay={history.replay}
							onSelectCategory={selectCategory}
							onToggleCategorySelection={(id) => toggleGroupSelection([id])}
							onToggleGroupSelection={toggleGroupSelection}
							onRemoveSelection={removeSelection}
							onAssign={history.editAssignment}
							onMove={moveCategoryMoney}
							onError={showError}
						/>
						{!amountLocked && (
							<MoveMoneyDialog
								budgetId={budgetId}
								month={month}
								gridData={data}
								open={movePreset !== null}
								onOpenChange={(open) => {
									if (!open) setMovePreset(null);
								}}
								{...movePreset}
							/>
						)}
					</>
				) : isPending ? (
					<>
						<Skeleton className="h-16 w-full" />
						<Skeleton className="h-64 w-full" />
					</>
				) : (
					<div className="space-y-2">
						<p role="alert">
							{loadError?.message ?? "Could not load the budget grid."}
						</p>
						<Button variant="outline" onClick={() => void refetch()}>
							Try Again
						</Button>
					</div>
				)}
			</div>
			<aside className="sticky top-0 hidden max-h-[85dvh] w-80 shrink-0 overflow-auto rounded-lg border bg-card p-4 lg:block">
				{!sheetOpen && (inspector ?? <Skeleton className="h-36 w-full" />)}
			</aside>
		</div>
	);
}

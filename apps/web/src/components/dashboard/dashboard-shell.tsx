import {
	closestCenter,
	DndContext,
	type DragEndEvent,
	KeyboardSensor,
	PointerSensor,
	useSensor,
	useSensors,
} from "@dnd-kit/core";
import {
	arrayMove,
	SortableContext,
	sortableKeyboardCoordinates,
	useSortable,
	verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useQueryClient } from "@tanstack/react-query";
import {
	EyeOff,
	GripVertical,
	RotateCcw,
	SlidersHorizontal,
} from "lucide-react";
import { useId, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { BudgetSummary } from "@/lib/contracts/budget";
import {
	BUDGET_MODE_LABELS,
	type DashboardLandingTab,
	type DashboardWidgetId,
} from "@/lib/contracts/common";
import {
	type DashboardResponse,
	type DashboardWidgetMeta,
	mergeVisibleDashboardWidgetOrder,
} from "@/lib/contracts/dashboard";
import { queryKeys } from "@/lib/contracts/query-keys";
import {
	useDashboard,
	useResetDashboardPreferences,
	useUpdateDashboardPreferences,
} from "@/lib/hooks/use-dashboard-preferences";
import { cn } from "@/lib/utils";
import { AccountsSummaryBand } from "./accounts-summary-band";
import { BudgetSnapshotBand } from "./budget-snapshot-band";
import { CashFlowBand } from "./cash-flow-band";
import { DashboardWidgetDock } from "./dashboard-widget-dock";
import { GoalsProgressBand } from "./goals-progress-band";
import { InvestmentsSummaryBand } from "./investments-summary-band";
import { NetWorthTrendBand } from "./net-worth-trend-band";
import { RecentTransactionsBand } from "./recent-transactions-band";
import { UpcomingRecurringBand } from "./upcoming-recurring-band";

function WidgetBodySkeleton(): React.ReactElement {
	return (
		<div role="status" className="space-y-2">
			<Skeleton className="h-7 w-32" />
			<Skeleton className="h-16 w-full" />
		</div>
	);
}

function renderWidgetBody(
	widgetId: DashboardWidgetId,
	dashboard: DashboardResponse,
	readOnly: boolean,
): React.ReactElement {
	if (widgetId === "budget_snapshot") {
		const payload = dashboard.payloads.budget_snapshot;
		if (!payload) return <WidgetBodySkeleton />;
		return (
			<BudgetSnapshotBand
				payload={payload}
				budgetId={dashboard.budgetId}
				currency={dashboard.currency}
			/>
		);
	}
	if (widgetId === "net_worth") {
		const payload = dashboard.payloads.net_worth;
		if (!payload) return <WidgetBodySkeleton />;
		return (
			<NetWorthTrendBand
				payload={payload}
				budgetId={dashboard.budgetId}
				currency={dashboard.currency}
			/>
		);
	}
	if (widgetId === "cash_flow") {
		const payload = dashboard.payloads.cash_flow;
		if (!payload) return <WidgetBodySkeleton />;
		return (
			<CashFlowBand
				payload={payload}
				budgetId={dashboard.budgetId}
				currency={dashboard.currency}
			/>
		);
	}
	if (widgetId === "accounts_summary") {
		const payload = dashboard.payloads.accounts_summary;
		if (!payload) return <WidgetBodySkeleton />;
		return (
			<AccountsSummaryBand
				payload={payload}
				budgetId={dashboard.budgetId}
				currency={dashboard.currency}
			/>
		);
	}
	if (widgetId === "upcoming_recurring") {
		const payload = dashboard.payloads.upcoming_recurring;
		if (!payload) return <WidgetBodySkeleton />;
		return (
			<UpcomingRecurringBand
				payload={payload}
				budgetId={dashboard.budgetId}
				currency={dashboard.currency}
				readOnly={readOnly}
			/>
		);
	}
	if (widgetId === "recent_transactions") {
		const payload = dashboard.payloads.recent_transactions;
		if (!payload) return <WidgetBodySkeleton />;
		return (
			<RecentTransactionsBand
				payload={payload}
				budgetId={dashboard.budgetId}
				mode={dashboard.mode}
				currency={dashboard.currency}
				readOnly={readOnly}
			/>
		);
	}
	if (widgetId === "goals_progress") {
		const payload = dashboard.payloads.goals_progress;
		if (!payload) return <WidgetBodySkeleton />;
		return (
			<GoalsProgressBand
				payload={payload}
				budgetId={dashboard.budgetId}
				currency={dashboard.currency}
			/>
		);
	}
	if (widgetId === "investments_summary") {
		const payload = dashboard.payloads.investments_summary;
		if (!payload) return <WidgetBodySkeleton />;
		return (
			<InvestmentsSummaryBand
				payload={payload}
				budgetId={dashboard.budgetId}
				currency={dashboard.currency}
			/>
		);
	}
	return <p className="text-sm text-muted-foreground">Widget unavailable.</p>;
}

function SortableStreamBand({
	widget,
	dashboard,
	readOnly,
	showControls,
	saving,
	onHide,
}: {
	widget: DashboardWidgetMeta;
	dashboard: DashboardResponse;
	/** Viewer: hides the bands' write actions, not their layout controls. */
	readOnly: boolean;
	showControls: boolean;
	saving: boolean;
	onHide: (widgetId: DashboardWidgetId) => void;
}): React.ReactElement {
	const {
		attributes,
		listeners,
		setNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable({ id: widget.id, disabled: saving });

	return (
		<section
			ref={setNodeRef}
			data-dashboard-band={widget.id}
			aria-label={widget.label}
			style={{
				transform: CSS.Transform.toString(transform),
				transition,
			}}
			className={cn(
				"rounded-xl border border-border bg-card shadow-xs transition-shadow",
				isDragging && "z-10 ring-2 ring-primary/40 shadow-md",
			)}
		>
			<div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-12 md:items-start">
				<div className="flex items-start justify-between gap-2 md:col-span-4 md:border-r md:border-border/60 md:pr-4">
					<div className="flex items-start gap-2">
						<button
							type="button"
							{...attributes}
							{...listeners}
							disabled={saving}
							aria-label={`Drag to reorder ${widget.label}`}
							title={`Drag vertically to reorder ${widget.label}`}
							className="mt-0.5 cursor-grab touch-none rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-50"
						>
							<GripVertical aria-hidden="true" className="size-4" />
						</button>
						<div>
							<h2 className="text-sm font-semibold">{widget.label}</h2>
							<p className="mt-0.5 text-xs text-muted-foreground">
								{widget.description}
							</p>
						</div>
					</div>
					{showControls && (
						<Button
							type="button"
							size="icon-xs"
							variant="ghost"
							disabled={saving}
							onClick={() => onHide(widget.id)}
							aria-label={`Hide ${widget.label}`}
							title={`Hide ${widget.label}`}
						>
							<EyeOff aria-hidden="true" className="size-3.5" />
						</Button>
					)}
				</div>

				<div className="md:col-span-8">
					{renderWidgetBody(widget.id, dashboard, readOnly)}
				</div>
			</div>
		</section>
	);
}

export function DashboardShell({
	userId,
	budget,
}: {
	userId: string;
	budget: BudgetSummary;
}): React.ReactElement {
	const [dockOpen, setDockOpen] = useState(true);
	const dockId = useId();
	const queryClient = useQueryClient();
	const dashboardQuery = useDashboard(userId, budget.id);
	const updatePreferences = useUpdateDashboardPreferences(userId, budget.id);
	const resetPreferences = useResetDashboardPreferences(userId, budget.id);
	const saving = updatePreferences.isPending || resetPreferences.isPending;

	const sensors = useSensors(
		useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
		useSensor(KeyboardSensor, {
			coordinateGetter: sortableKeyboardCoordinates,
		}),
	);

	const dashboard = dashboardQuery.data;
	const visibleWidgets =
		dashboard?.widgets.filter((widget) => widget.visible) ?? [];

	async function handleDragEnd(event: DragEndEvent) {
		if (!dashboard) return;
		const { active, over } = event;
		if (!over || active.id === over.id) return;

		const visibleIds = visibleWidgets.map((widget) => widget.id);
		const oldIndex = visibleIds.indexOf(active.id as DashboardWidgetId);
		const newIndex = visibleIds.indexOf(over.id as DashboardWidgetId);
		if (oldIndex === -1 || newIndex === -1) return;

		const reorderedVisibleIds = arrayMove(visibleIds, oldIndex, newIndex);
		const mergedOrder = mergeVisibleDashboardWidgetOrder(
			dashboard.preferences.widgetOrder,
			reorderedVisibleIds,
		);

		const dashKey = queryKeys.dashboard(userId, budget.id);
		await queryClient.cancelQueries({ queryKey: dashKey });
		const previous = queryClient.getQueryData<DashboardResponse>(dashKey);
		const current = previous ?? dashboard;
		const widgetById = new Map(
			current.widgets.map((widget) => [widget.id, widget]),
		);
		const optimisticWidgets = mergedOrder
			.map((id) => widgetById.get(id))
			.filter((widget): widget is DashboardWidgetMeta => widget !== undefined);

		queryClient.setQueryData<DashboardResponse>(dashKey, {
			...current,
			preferences: {
				...current.preferences,
				widgetOrder: mergedOrder,
			},
			widgets: optimisticWidgets,
		});

		resetPreferences.reset();
		updatePreferences.mutate(
			{ widgetOrder: mergedOrder },
			{
				onError: () => {
					if (previous) {
						queryClient.setQueryData(dashKey, previous);
					}
				},
			},
		);
	}

	function handleToggleWidget(widgetId: DashboardWidgetId) {
		if (!dashboard) return;
		const hidden = new Set(dashboard.preferences.hiddenWidgetIds);
		if (hidden.has(widgetId)) {
			hidden.delete(widgetId);
		} else {
			hidden.add(widgetId);
		}
		resetPreferences.reset();
		updatePreferences.mutate({ hiddenWidgetIds: Array.from(hidden) });
	}

	function handleChangeLandingTab(defaultLandingTab: DashboardLandingTab) {
		resetPreferences.reset();
		updatePreferences.mutate({ defaultLandingTab });
	}

	function handleResetDefaults() {
		updatePreferences.reset();
		resetPreferences.mutate();
	}

	const mutationError = updatePreferences.error ?? resetPreferences.error;

	return (
		<div className="mx-auto max-w-5xl space-y-4">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div>
					<div className="flex flex-wrap items-center gap-2">
						<h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
						<Badge variant="secondary">{BUDGET_MODE_LABELS[budget.mode]}</Badge>
					</div>
					<p className="text-sm text-muted-foreground">
						Focus Stream overview for {budget.name}.
					</p>
				</div>
				<Button
					type="button"
					size="sm"
					variant={dockOpen ? "default" : "outline"}
					aria-expanded={dockOpen}
					aria-controls={dockId}
					onClick={() => setDockOpen((open) => !open)}
					className="gap-1.5"
				>
					<SlidersHorizontal aria-hidden="true" className="size-3.5" />
					{dockOpen ? "Hide Widget Dock" : "Widget Dock"}
				</Button>
			</div>

			{mutationError && (
				<p role="alert" className="text-sm text-destructive">
					{mutationError.message}
				</p>
			)}

			{dashboardQuery.isPending ? (
				<div role="status" className="space-y-3">
					<span className="sr-only">Loading dashboard…</span>
					<Skeleton className="h-24 w-full rounded-xl" />
					<Skeleton className="h-36 w-full rounded-xl" />
					<Skeleton className="h-36 w-full rounded-xl" />
				</div>
			) : dashboardQuery.isError || !dashboard ? (
				<p role="alert" className="text-sm text-destructive">
					Unable to load dashboard.
				</p>
			) : (
				<>
					{dockOpen && (
						<DashboardWidgetDock
							id={dockId}
							mode={budget.mode}
							widgets={dashboard.widgets}
							defaultLandingTab={dashboard.preferences.defaultLandingTab}
							saving={saving}
							onToggleWidget={handleToggleWidget}
							onChangeLandingTab={handleChangeLandingTab}
							onResetDefaults={handleResetDefaults}
							onClose={() => setDockOpen(false)}
						/>
					)}

					{visibleWidgets.length > 0 ? (
						<DndContext
							sensors={sensors}
							collisionDetection={closestCenter}
							onDragEnd={handleDragEnd}
						>
							<SortableContext
								items={visibleWidgets.map((widget) => widget.id)}
								strategy={verticalListSortingStrategy}
							>
								<div className="space-y-3">
									{visibleWidgets.map((widget) => (
										<SortableStreamBand
											key={widget.id}
											widget={widget}
											dashboard={dashboard}
											readOnly={budget.role === "viewer"}
											showControls={dockOpen}
											saving={saving}
											onHide={handleToggleWidget}
										/>
									))}
								</div>
							</SortableContext>
						</DndContext>
					) : (
						<div className="space-y-3 rounded-xl border border-dashed border-border p-8 text-center">
							<p className="text-sm font-medium">All widgets are hidden.</p>
							<p className="text-xs text-muted-foreground">
								Re-enable a widget in the Widget Dock or reset to mode defaults.
							</p>
							<div className="flex flex-wrap justify-center gap-2 pt-1">
								{!dockOpen && (
									<Button
										type="button"
										size="sm"
										variant="outline"
										onClick={() => setDockOpen(true)}
									>
										<SlidersHorizontal
											aria-hidden="true"
											className="size-3.5"
										/>
										Open Widget Dock
									</Button>
								)}
								<Button
									type="button"
									size="sm"
									variant="default"
									disabled={saving}
									onClick={handleResetDefaults}
								>
									<RotateCcw aria-hidden="true" className="size-3.5" />
									Reset Mode Defaults
								</Button>
							</div>
						</div>
					)}
				</>
			)}
		</div>
	);
}

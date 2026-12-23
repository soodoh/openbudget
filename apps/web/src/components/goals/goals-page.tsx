import { ArrowLeft, Lock, Plus, Target } from "lucide-react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type {
	GoalKind,
	GoalLiabilityTrackingPath,
	Minor,
} from "@/lib/contracts/common";
import type {
	DoubleCountConflict,
	GoalDto,
	ResolveDoubleCountInput,
	SetFundAllocationInput,
	UpdateGoalInput,
} from "@/lib/contracts/goals";
import {
	useAmountEditsLocked,
	useFormatAmount,
	useHideAmounts,
} from "@/lib/hide-amounts";
import { useForecastMonth } from "@/lib/hooks/use-forecast";
import {
	useCreateGoal,
	useDeleteGoal,
	useGoals,
	useReorderGoals,
	useResolveDoubleCount,
	useSetFundAllocation,
	useSetLiabilityTracking,
	useTrimToFit,
	useUpdateGoal,
} from "@/lib/hooks/use-goals";
import { currentBudgetMonth } from "@/lib/planning/budget-month";
import { leftToBudget } from "@/lib/planning/forecast-month-engine";
import { cn } from "@/lib/utils";
import { AccountAllocationGuard } from "./account-allocation-guard";
import { DoubleCountGuardBanner } from "./double-count-guard-banner";
import { GoalFormDialog, type GoalFormSubmitPayload } from "./goal-form-dialog";
import { formatGoalMonth } from "./goal-projection-chart";
import { PayDownGoalCanvas } from "./pay-down-goal-canvas";
import { PayDownGoalFormDialog } from "./pay-down-goal-form-dialog";
import {
	LOAN_PLANNER_SECTION_ID,
	PlannerRail,
	type PlannerRailSection,
	type PlannerSelection,
} from "./planner-rail";
import { SaveUpGoalCanvas } from "./save-up-goal-canvas";

/** The selection of an item in one of `extraSections`. */
type ExtraSelection = Extract<PlannerSelection, { kind: "custom" }>;

export function GoalsPage({
	budgetId,
	currency,
	timezone,
	readOnly,
	extraSections,
	renderExtraCanvas,
	hasExtraItem = () => true,
	extraError,
}: {
	budgetId: string;
	currency: string;
	timezone: string;
	readOnly: boolean;
	/** Extension seam for the Loan Planner (#51). */
	extraSections?: (
		selected: PlannerSelection | null,
		onSelect: (selection: PlannerSelection) => void,
	) => PlannerRailSection[];
	/** Extension seam for rendering canvases belonging to `extraSections`. */
	renderExtraCanvas?: (selection: ExtraSelection) => React.ReactNode;
	/**
	 * Whether `extraSections` has this item; null while that is still loading.
	 * A selected item that goes away gives up the selection.
	 */
	hasExtraItem?: (selection: ExtraSelection) => boolean | null;
	/** Why `extraSections` couldn't load. */
	extraError?: Error | null;
}) {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	const amountLocked = useAmountEditsLocked(readOnly);
	const currentMonth = useMemo(() => currentBudgetMonth(timezone), [timezone]);

	const {
		data: goalsData,
		isPending: goalsPending,
		error: goalsError,
		refetch: refetchGoals,
	} = useGoals(budgetId);
	const {
		data: forecastMonth,
		isPending: forecastPending,
		error: forecastError,
	} = useForecastMonth(budgetId, currentMonth);

	const createGoal = useCreateGoal(budgetId);
	const updateGoal = useUpdateGoal(budgetId);
	const deleteGoal = useDeleteGoal(budgetId);
	const reorderGoals = useReorderGoals(budgetId);
	const setFundAllocation = useSetFundAllocation(budgetId);
	const trimToFit = useTrimToFit(budgetId);
	const setLiabilityTracking = useSetLiabilityTracking(budgetId);
	const resolveDoubleCount = useResolveDoubleCount(budgetId);
	const trackingPending =
		setLiabilityTracking.isPending || resolveDoubleCount.isPending;

	const goals = goalsData?.goals ?? [];
	const accountAllocations = goalsData?.accountAllocations ?? [];
	const [selection, setSelection] = useState<PlannerSelection | null>(null);
	const [mobileShowDetail, setMobileShowDetail] = useState(false);
	/** The open form: a new Goal of `kind`, or `goal` being edited. */
	const [dialog, setDialog] = useState<{
		kind: GoalKind;
		goal: GoalDto | null;
	} | null>(null);
	if (amountLocked && dialog) setDialog(null);
	const [mutationError, setMutationError] = useState<string | null>(null);
	const [previewMonthlyDelta, setPreviewMonthlyDelta] = useState<Minor>(0);
	const canvasRef = useRef<HTMLElement>(null);
	// Back to the default, and on a narrow screen to the rail, rather than to
	// an item the user didn't pick.
	if (selection?.kind === "custom" && hasExtraItem(selection) === false) {
		setSelection(null);
		setMobileShowDetail(false);
	}
	// An extra item picked from far down the rail or a Goal starts at its top.
	useLayoutEffect(() => {
		const canvas = canvasRef.current;
		if (selection?.kind !== "custom" || !canvas) return;
		if (canvas.getBoundingClientRect().top < 0) canvas.scrollIntoView();
	}, [selection]);

	// Keep selection valid as goals are loaded, created, or deleted.
	const effectiveSelection: PlannerSelection | null = useMemo(() => {
		if (selection?.kind === "custom") return selection;
		if (
			selection &&
			goals.some(
				(goal) => goal.kind === selection.kind && goal.id === selection.id,
			)
		) {
			return selection;
		}
		const first = goals.find((g) => !g.isArchived) ?? goals[0];
		return first ? { kind: first.kind, id: first.id } : null;
	}, [selection, goals]);

	const selectedGoal =
		effectiveSelection && effectiveSelection.kind !== "custom"
			? (goals.find((g) => g.id === effectiveSelection.id) ?? null)
			: null;
	const handleSelect = useCallback((next: PlannerSelection) => {
		setSelection(next);
		setPreviewMonthlyDelta(0);
		setMobileShowDetail(true);
	}, []);

	const railSections = extraSections?.(effectiveSelection, handleSelect) ?? [];
	const loanPlannerItem = (accountId: string): ExtraSelection => ({
		kind: "custom",
		sectionId: LOAN_PLANNER_SECTION_ID,
		id: accountId,
	});
	const loanPlanner =
		renderExtraCanvas &&
		railSections.some(({ id }) => id === LOAN_PLANNER_SECTION_ID)
			? {
					has: (accountId: string) => hasExtraItem(loanPlannerItem(accountId)),
					open: (accountId: string) => handleSelect(loanPlannerItem(accountId)),
				}
			: undefined;

	function openCreateDialog(kind: GoalKind) {
		setMutationError(null);
		setDialog({ kind, goal: null });
	}

	function openEditDialog(goal: GoalDto) {
		setMutationError(null);
		setDialog({ kind: goal.kind, goal });
	}

	async function handleDialogSubmit(payload: GoalFormSubmitPayload) {
		setMutationError(null);
		try {
			if (payload.mode === "create") {
				const created = await createGoal.mutateAsync(payload.input);
				setSelection({ kind: created.kind, id: created.id });
				setMobileShowDetail(true);
			} else {
				await updateGoal.mutateAsync({
					goalId: payload.goalId,
					input: payload.input,
				});
			}
			setDialog(null);
		} catch (err) {
			setMutationError(
				err instanceof Error ? err.message : "Could not save Goal",
			);
		}
	}

	async function handleGoalUpdate(
		goalId: string,
		input: UpdateGoalInput,
	): Promise<boolean> {
		setMutationError(null);
		try {
			await updateGoal.mutateAsync({ goalId, input });
			return true;
		} catch (err) {
			setMutationError(
				err instanceof Error ? err.message : "Could not update Goal",
			);
			return false;
		}
	}

	async function handleSetAllocation(
		goalId: string,
		accountId: string,
		input: SetFundAllocationInput,
	) {
		setMutationError(null);
		try {
			await setFundAllocation.mutateAsync({ goalId, accountId, input });
		} catch (err) {
			setMutationError(
				err instanceof Error ? err.message : "Could not save Fund Allocation",
			);
		}
	}

	async function handleTrimToFit(accountId: string) {
		setMutationError(null);
		try {
			await trimToFit.mutateAsync(accountId);
		} catch (err) {
			setMutationError(
				err instanceof Error ? err.message : "Could not trim Fund Allocations",
			);
		}
	}

	async function handleSetTracking(
		goalId: string,
		accountId: string,
		trackingPath: GoalLiabilityTrackingPath,
	) {
		setMutationError(null);
		try {
			await setLiabilityTracking.mutateAsync({
				goalId,
				accountId,
				input: { trackingPath },
			});
		} catch (err) {
			setMutationError(
				err instanceof Error ? err.message : "Could not change tracking",
			);
		}
	}

	async function handleResolveDoubleCount(
		{ goalId, accountId }: DoubleCountConflict,
		resolution: ResolveDoubleCountInput["resolution"],
	) {
		setMutationError(null);
		try {
			await resolveDoubleCount.mutateAsync({
				goalId,
				accountId,
				input: { resolution },
			});
		} catch (err) {
			setMutationError(
				err instanceof Error ? err.message : "Could not resolve double count",
			);
			// Another member may have resolved it first; show how it stands now.
			void refetchGoals();
		}
	}

	async function handleGoalDelete(goalId: string) {
		setMutationError(null);
		try {
			await deleteGoal.mutateAsync(goalId);
			setPreviewMonthlyDelta(0);
			setMobileShowDetail(false);
		} catch (err) {
			setMutationError(
				err instanceof Error ? err.message : "Could not delete Goal",
			);
		}
	}

	async function handleReorder(goalIds: string[]) {
		setMutationError(null);
		try {
			await reorderGoals.mutateAsync(goalIds);
		} catch (err) {
			setMutationError(
				err instanceof Error ? err.message : "Could not reorder Goals",
			);
		}
	}

	const dialogProps = {
		open: true,
		onOpenChange: (open: boolean) => {
			if (!open) setDialog(null);
		},
		currency,
		saving: createGoal.isPending || updateGoal.isPending,
		error: mutationError,
		onSubmit: (payload: GoalFormSubmitPayload) =>
			void handleDialogSubmit(payload),
	};

	// Live Forecast Planned Goals & Left to Budget ribbon
	const basePlannedGoals =
		forecastMonth?.totals.plannedGoals ?? goalsData?.totalPlannedGoals ?? 0;
	const livePlannedGoals = Math.max(0, basePlannedGoals + previewMonthlyDelta);
	const liveLeftToBudget = forecastMonth
		? leftToBudget(
				forecastMonth.totals.expectedIncome,
				forecastMonth.totals.plannedExpenses,
				livePlannedGoals,
			)
		: null;

	return (
		<div className="space-y-4">
			{/* Header & Live Forecast Planned Goals / Left to Budget Ribbon */}
			<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div>
					<div className="flex items-center gap-2">
						<h1 className="text-xl font-semibold tracking-tight">Goals</h1>
						{readOnly && (
							<Badge variant="secondary" className="gap-1 text-xs">
								<Lock className="size-3" aria-hidden="true" />
								View only
							</Badge>
						)}
					</div>
					<p className="text-xs text-muted-foreground">
						Plan Save Up and Pay Down Goals and track how their monthly payments
						shape {formatGoalMonth(currentMonth)} Left to Budget.
					</p>
				</div>

				<div
					data-testid="forecast-goals-ribbon"
					className="flex flex-wrap items-center gap-4 rounded-xl border bg-card px-3.5 py-2 text-xs"
				>
					<div className="flex items-center gap-1.5">
						<span className="text-muted-foreground">Planned Goals:</span>
						<span
							data-testid="ribbon-planned-goals"
							className="font-semibold tabular-nums"
						>
							{formatAmount(livePlannedGoals, currency)}/mo
						</span>
					</div>
					<div className="flex items-center gap-1.5">
						<span className="text-muted-foreground">Left to Budget:</span>
						{liveLeftToBudget !== null ? (
							<span
								data-testid="ribbon-left-to-budget"
								className={cn(
									"font-semibold tabular-nums",
									!hideAmounts &&
										(liveLeftToBudget < 0
											? "text-destructive"
											: "text-emerald-700 dark:text-emerald-400"),
								)}
							>
								{formatAmount(liveLeftToBudget, currency)}
							</span>
						) : forecastError ? (
							<span
								data-testid="ribbon-left-to-budget"
								className="font-semibold text-muted-foreground"
							>
								Unavailable
							</span>
						) : forecastPending ? (
							<span
								data-testid="ribbon-left-to-budget"
								className="font-semibold text-muted-foreground"
							>
								Loading…
							</span>
						) : null}
					</div>
				</div>
			</div>

			{mutationError && (
				<p
					role="alert"
					className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
				>
					{mutationError}
				</p>
			)}

			{goalsError && (
				<p role="alert" className="text-sm text-destructive">
					{goalsError.message}
				</p>
			)}

			{forecastError && (
				<p role="alert" className="text-sm text-destructive">
					{forecastError.message}
				</p>
			)}

			{extraError && (
				<p role="alert" className="text-sm text-destructive">
					{extraError.message}
				</p>
			)}

			<DoubleCountGuardBanner
				conflicts={goalsData?.doubleCountConflicts ?? []}
				currency={currency}
				disabled={amountLocked || trackingPending}
				onResolve={(conflict, resolution) =>
					void handleResolveDoubleCount(conflict, resolution)
				}
			/>

			{goalsPending ? (
				<div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
					<Skeleton className="h-64 lg:col-span-4" />
					<Skeleton className="h-80 lg:col-span-8" />
				</div>
			) : (
				<div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
					{/* LEFT MASTER PLANNER RAIL (Variant C) */}
					<aside
						aria-label="Goals Planner Rail"
						className={cn(
							"lg:col-span-4",
							mobileShowDetail ? "hidden lg:block" : "block",
						)}
					>
						<PlannerRail
							goals={goals}
							selected={effectiveSelection}
							onSelect={handleSelect}
							currency={currency}
							readOnly={readOnly}
							amountLocked={amountLocked}
							onCreateGoal={openCreateDialog}
							onEditGoal={openEditDialog}
							onToggleArchive={(goal) =>
								void handleGoalUpdate(goal.id, {
									isArchived: !goal.isArchived,
								})
							}
							onReorderGoals={(ids) => void handleReorder(ids)}
							extraSections={railSections}
							footerSlot={
								<AccountAllocationGuard
									accounts={accountAllocations}
									goals={goals}
									currency={currency}
									amountLocked={amountLocked}
									trimming={trimToFit.isPending}
									onTrim={(accountId) => void handleTrimToFit(accountId)}
								/>
							}
						/>
					</aside>

					{/* RIGHT FOCUSED CANVAS */}
					<section
						ref={canvasRef}
						aria-label="Goal Detail Canvas"
						className={cn(
							"min-w-0 space-y-4 lg:col-span-8",
							!mobileShowDetail ? "hidden lg:block" : "block",
						)}
					>
						{/* Mobile drill-back bar */}
						<div className="lg:hidden">
							<Button
								type="button"
								size="sm"
								variant="ghost"
								onClick={() => setMobileShowDetail(false)}
								className="h-8 gap-1.5 px-2 text-xs"
							>
								<ArrowLeft className="size-3.5" aria-hidden="true" />
								Back to Goals list
							</Button>
						</div>

						{effectiveSelection?.kind === "custom" && renderExtraCanvas ? (
							renderExtraCanvas(effectiveSelection)
						) : selectedGoal?.kind === "pay_down" ? (
							<PayDownGoalCanvas
								key={selectedGoal.id}
								goal={selectedGoal}
								currentMonth={currentMonth}
								currency={currency}
								readOnly={readOnly}
								amountLocked={amountLocked}
								trackingPending={trackingPending}
								onEdit={() => openEditDialog(selectedGoal)}
								onUpdate={(input) => handleGoalUpdate(selectedGoal.id, input)}
								onDelete={() => void handleGoalDelete(selectedGoal.id)}
								onPreviewMonthlyPlannedDelta={setPreviewMonthlyDelta}
								onSetTracking={(accountId, trackingPath) =>
									void handleSetTracking(
										selectedGoal.id,
										accountId,
										trackingPath,
									)
								}
								loanPlanner={loanPlanner}
							/>
						) : selectedGoal ? (
							<SaveUpGoalCanvas
								key={selectedGoal.id}
								goal={selectedGoal}
								currentMonth={currentMonth}
								currency={currency}
								readOnly={readOnly}
								amountLocked={amountLocked}
								onEdit={() => openEditDialog(selectedGoal)}
								onUpdate={(input) => handleGoalUpdate(selectedGoal.id, input)}
								onDelete={() => void handleGoalDelete(selectedGoal.id)}
								onPreviewMonthlyPlannedDelta={setPreviewMonthlyDelta}
								accountAllocations={accountAllocations}
								onSetAllocation={(accountId, input) =>
									handleSetAllocation(selectedGoal.id, accountId, input)
								}
							/>
						) : (
							<Card>
								<CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
									<div className="flex size-12 items-center justify-center rounded-xl bg-muted">
										<Target
											className="size-6 text-muted-foreground"
											aria-hidden="true"
										/>
									</div>
									<div className="space-y-1">
										<h2 className="text-base font-semibold">
											No Save Up Goals yet
										</h2>
										<p className="max-w-sm text-xs text-muted-foreground">
											Create a Save Up Goal to plan monthly contributions and
											watch your compounding projection against your target.
										</p>
									</div>
									<Button
										type="button"
										disabled={amountLocked}
										onClick={() => openCreateDialog("save_up")}
										className="gap-1.5"
									>
										<Plus className="size-4" aria-hidden="true" />
										Create Save Up Goal
									</Button>
								</CardContent>
							</Card>
						)}
					</section>
				</div>
			)}

			{dialog && dialog.kind === "save_up" && (
				<GoalFormDialog
					{...dialogProps}
					editingGoal={dialog.goal?.kind === "save_up" ? dialog.goal : null}
				/>
			)}
			{dialog && dialog.kind === "pay_down" && (
				<PayDownGoalFormDialog
					{...dialogProps}
					budgetId={budgetId}
					editingGoal={dialog.goal?.kind === "pay_down" ? dialog.goal : null}
					liabilityAccounts={goalsData?.liabilityAccounts ?? []}
				/>
			)}
		</div>
	);
}

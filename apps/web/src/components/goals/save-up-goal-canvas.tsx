import {
	Archive,
	ArchiveRestore,
	CheckCircle2,
	Pencil,
	RotateCcw,
	Target,
	Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Minor, Month } from "@/lib/contracts/common";
import type {
	AccountAllocationSummary,
	GoalDto,
	SetFundAllocationInput,
	UpdateGoalInput,
} from "@/lib/contracts/goals";
import { getMinorUnitExponent } from "@/lib/currency";
import { useFormatAmount } from "@/lib/hide-amounts";
import { computeSaveUpProjection } from "@/lib/planning/goal-projection";
import { FundAllocations, fundAllocationRows } from "./fund-allocations";
import { formatGoalMonth, GoalProjectionChart } from "./goal-projection-chart";
import { GoalStatusBadge } from "./goal-status-badge";
import { GoalTransactions } from "./goal-transactions";
import { useAllocationDrafts } from "./use-allocation-drafts";

function sliderStepForCurrency(currency: string): number {
	const exp = getMinorUnitExponent(currency);
	if (exp === 0) return 100;
	if (exp === 3) return 25_000;
	return 2_500;
}

export function SaveUpGoalCanvas({
	goal,
	currentMonth,
	currency,
	readOnly,
	amountLocked,
	onEdit,
	onUpdate,
	onDelete,
	onPreviewMonthlyPlannedDelta,
	accountAllocations,
	onSetAllocation,
}: {
	goal: GoalDto;
	currentMonth: Month;
	currency: string;
	readOnly: boolean;
	amountLocked: boolean;
	onEdit: () => void;
	onUpdate: (input: UpdateGoalInput) => Promise<boolean>;
	onDelete: () => void;
	onPreviewMonthlyPlannedDelta: (delta: Minor) => void;
	accountAllocations: AccountAllocationSummary[];
	onSetAllocation: (
		accountId: string,
		input: SetFundAllocationInput,
	) => Promise<void>;
}) {
	const formatAmount = useFormatAmount();
	const persistedGrowthBps = goal.expectedAnnualGrowthBps ?? 0;
	const [draftMonthlyPlanned, setDraftMonthlyPlanned] = useState(
		goal.monthlyPlanned,
	);
	const [draftGrowthBps, setDraftGrowthBps] = useState(persistedGrowthBps);
	const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const pendingPatchRef = useRef<UpdateGoalInput | null>(null);
	const isMountedRef = useRef(true);
	const monthlySeqRef = useRef(0);
	const growthSeqRef = useRef(0);
	const persistedMonthlyRef = useRef(goal.monthlyPlanned);
	const persistedGrowthRef = useRef(persistedGrowthBps);
	persistedMonthlyRef.current = goal.monthlyPlanned;
	persistedGrowthRef.current = persistedGrowthBps;

	// Sync each slider draft independently when its persisted field changes.
	useEffect(() => {
		setDraftMonthlyPlanned(goal.monthlyPlanned);
		onPreviewMonthlyPlannedDelta(0);
	}, [goal.monthlyPlanned, onPreviewMonthlyPlannedDelta]);

	useEffect(() => {
		setDraftGrowthBps(persistedGrowthBps);
	}, [persistedGrowthBps]);

	useEffect(() => {
		isMountedRef.current = true;
		return () => {
			isMountedRef.current = false;
			if (debounceRef.current) clearTimeout(debounceRef.current);
		};
	}, []);

	async function commitPatch(toSend: UpdateGoalInput) {
		const monthlySeq =
			toSend.monthlyPlanned !== undefined ? monthlySeqRef.current : null;
		const growthSeq =
			toSend.expectedAnnualGrowthBps !== undefined
				? growthSeqRef.current
				: null;
		const ok = await onUpdate(toSend);
		if (!ok && isMountedRef.current) {
			if (
				monthlySeq !== null &&
				monthlySeq === monthlySeqRef.current &&
				pendingPatchRef.current?.monthlyPlanned === undefined
			) {
				setDraftMonthlyPlanned(persistedMonthlyRef.current);
				onPreviewMonthlyPlannedDelta(0);
			}
			if (
				growthSeq !== null &&
				growthSeq === growthSeqRef.current &&
				pendingPatchRef.current?.expectedAnnualGrowthBps === undefined
			) {
				setDraftGrowthBps(persistedGrowthRef.current);
			}
		}
	}

	function scheduleCommit(patch: UpdateGoalInput) {
		if (patch.monthlyPlanned !== undefined) monthlySeqRef.current += 1;
		if (patch.expectedAnnualGrowthBps !== undefined) growthSeqRef.current += 1;
		pendingPatchRef.current = { ...pendingPatchRef.current, ...patch };
		if (debounceRef.current) clearTimeout(debounceRef.current);
		debounceRef.current = setTimeout(() => {
			if (pendingPatchRef.current) {
				const toSend = pendingPatchRef.current;
				pendingPatchRef.current = null;
				void commitPatch(toSend);
			}
		}, 200);
	}

	function flushCommit() {
		if (debounceRef.current) {
			clearTimeout(debounceRef.current);
			debounceRef.current = null;
		}
		if (pendingPatchRef.current) {
			const toSend = pendingPatchRef.current;
			pendingPatchRef.current = null;
			void commitPatch(toSend);
		}
	}

	const { drafts, edit, flush } = useAllocationDrafts(onSetAllocation);
	const allocationRows = fundAllocationRows(goal, accountAllocations, drafts);
	const allocationDelta = allocationRows.reduce(
		(sum, row) => sum + row.amount - row.savedAmount,
		0,
	);

	const liveProjection = computeSaveUpProjection({
		targetAmount: goal.targetAmount,
		targetDate: goal.targetDate,
		monthlyPlanned: draftMonthlyPlanned,
		expectedAnnualGrowthBps: draftGrowthBps,
		currentMonth,
		allocated: goal.projection.allocated + allocationDelta,
		spendFromGoal: goal.projection.spendFromGoal,
		contributionsLinked: goal.projection.contributionsLinked,
	});

	// Compute slider bounds from persisted goal values so track scale stays
	// stable while dragging.
	const step = sliderStepForCurrency(currency);
	const maxMonthlySlider = Math.max(
		step * 80,
		goal.monthlyPlanned * 2,
		Math.ceil(
			((goal.projection.requiredMonthlyToHitTarget ?? 0) * 1.5) / step,
		) * step,
	);
	const maxGrowthSlider = Math.max(1200, persistedGrowthBps);
	const isActive = !goal.isArchived && !goal.isCompleted;

	return (
		<div className="space-y-4">
			<Card>
				<CardHeader className="pb-3">
					<div className="flex flex-wrap items-start justify-between gap-3">
						<div className="flex items-start gap-3">
							<div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
								<Target className="size-5" aria-hidden="true" />
							</div>
							<div className="space-y-1">
								<div className="flex flex-wrap items-center gap-2">
									<CardTitle className="text-lg">{goal.name}</CardTitle>
									<GoalStatusBadge status={liveProjection.status} />
									{goal.isCompleted && (
										<Badge variant="secondary">Completed</Badge>
									)}
									{goal.isArchived && <Badge variant="outline">Archived</Badge>}
								</div>
								<p className="text-xs text-muted-foreground">
									Target{" "}
									<span className="font-medium tabular-nums text-foreground">
										{formatAmount(goal.targetAmount, currency)}
									</span>
									{goal.targetDate ? (
										<>
											{" "}
											by {formatGoalMonth(goal.targetDate.slice(0, 7))} (
											{liveProjection.monthsRemaining}{" "}
											{liveProjection.monthsRemaining === 1
												? "month"
												: "months"}
											)
										</>
									) : liveProjection.projectedCompletionMonth ? (
										<>
											{" "}
											· No target date · Projected{" "}
											{formatGoalMonth(liveProjection.projectedCompletionMonth)}
										</>
									) : (
										<> · No target date</>
									)}
								</p>
							</div>
						</div>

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
								onClick={() =>
									void onUpdate({ isCompleted: !goal.isCompleted })
								}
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
					</div>
				</CardHeader>

				<CardContent className="space-y-4">
					{/* Hero KPI tiles */}
					<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
						<div className="rounded-lg border bg-card/50 p-3">
							<div className="text-[11px] font-medium text-muted-foreground">
								Net Funded
							</div>
							<div className="mt-1 text-base font-semibold tabular-nums">
								{formatAmount(liveProjection.netFunded, currency)}
							</div>
							<div className="mt-0.5 text-[11px] text-muted-foreground">
								{liveProjection.progressPct}% of target
							</div>
						</div>

						<div className="rounded-lg border bg-card/50 p-3">
							<div className="text-[11px] font-medium text-muted-foreground">
								Monthly Planned
							</div>
							<div className="mt-1 text-base font-semibold tabular-nums">
								{formatAmount(draftMonthlyPlanned, currency)}
							</div>
							<div className="mt-0.5 text-[11px] text-muted-foreground">
								{liveProjection.requiredMonthlyToHitTarget !== null
									? `Needs ${formatAmount(liveProjection.requiredMonthlyToHitTarget, currency)}/mo`
									: isActive
										? "Counts in Planned Goals"
										: "Excluded from Planned Goals"}
							</div>
						</div>

						<div className="rounded-lg border bg-card/50 p-3">
							<div className="text-[11px] font-medium text-muted-foreground">
								Projected at Target
							</div>
							<div className="mt-1 text-base font-semibold tabular-nums">
								{formatAmount(liveProjection.projectedAtTarget, currency)}
							</div>
							<div className="mt-0.5 text-[11px] text-muted-foreground">
								{liveProjection.projectedCompletionMonth
									? `Reaches target ${formatGoalMonth(liveProjection.projectedCompletionMonth)}`
									: "Increase contribution to reach target"}
							</div>
						</div>

						<div className="rounded-lg border bg-card/50 p-3">
							<div className="text-[11px] font-medium text-muted-foreground">
								Spend from Goal
							</div>
							<div className="mt-1 text-base font-semibold tabular-nums">
								{formatAmount(liveProjection.spendFromGoal, currency)}
							</div>
							<div className="mt-0.5 text-[11px] text-muted-foreground">
								Excluded from monthly Actual
							</div>
						</div>
					</div>

					{/* Interactive Sliders + Compounding Projection Curve */}
					<div className="grid grid-cols-1 gap-4 rounded-xl border bg-card/50 p-4 sm:grid-cols-12">
						<div className="space-y-4 sm:col-span-5">
							<div className="space-y-1.5">
								<div className="flex items-center justify-between text-xs">
									<label
										htmlFor={`goal-monthly-slider-${goal.id}`}
										className="font-medium text-muted-foreground"
									>
										Monthly Planned
									</label>
									<span className="font-semibold tabular-nums">
										{formatAmount(draftMonthlyPlanned, currency)}
									</span>
								</div>
								<input
									id={`goal-monthly-slider-${goal.id}`}
									type="range"
									aria-label="Monthly Planned"
									aria-valuetext={formatAmount(draftMonthlyPlanned, currency)}
									min={0}
									max={maxMonthlySlider}
									step={step}
									disabled={amountLocked}
									value={draftMonthlyPlanned}
									onChange={(e) => {
										const next = Number(e.target.value);
										setDraftMonthlyPlanned(next);
										if (isActive) {
											onPreviewMonthlyPlannedDelta(next - goal.monthlyPlanned);
										}
										scheduleCommit({ monthlyPlanned: next });
									}}
									onPointerUp={flushCommit}
									onKeyUp={flushCommit}
									onBlur={flushCommit}
									className="w-full accent-primary disabled:cursor-not-allowed disabled:opacity-50"
								/>
							</div>

							<div className="space-y-1.5">
								<div className="flex items-center justify-between text-xs">
									<label
										htmlFor={`goal-growth-slider-${goal.id}`}
										className="font-medium text-muted-foreground"
									>
										Expected Annual Growth
									</label>
									<span className="font-semibold tabular-nums">
										{(draftGrowthBps / 100).toFixed(1)}%
									</span>
								</div>
								<input
									id={`goal-growth-slider-${goal.id}`}
									type="range"
									aria-label="Expected Annual Growth"
									aria-valuetext={`${(draftGrowthBps / 100).toFixed(1)}%`}
									min={0}
									max={maxGrowthSlider}
									step={10}
									disabled={readOnly}
									value={draftGrowthBps}
									onChange={(e) => {
										const next = Number(e.target.value);
										setDraftGrowthBps(next);
										scheduleCommit({ expectedAnnualGrowthBps: next });
									}}
									onPointerUp={flushCommit}
									onKeyUp={flushCommit}
									onBlur={flushCommit}
									className="w-full accent-primary disabled:cursor-not-allowed disabled:opacity-50"
								/>
							</div>
						</div>

						<div className="sm:col-span-7">
							<GoalProjectionChart
								goalName={goal.name}
								targetAmount={goal.targetAmount}
								targetDate={goal.targetDate}
								projection={liveProjection}
								currency={currency}
							/>
						</div>
					</div>
				</CardContent>
			</Card>

			<FundAllocations
				goal={goal}
				rows={allocationRows}
				currency={currency}
				sliderStep={step}
				amountLocked={amountLocked}
				onEdit={edit}
				onFlush={(accountId) => void flush(accountId)}
			/>

			<GoalTransactions goal={goal} currency={currency} readOnly={readOnly} />
		</div>
	);
}

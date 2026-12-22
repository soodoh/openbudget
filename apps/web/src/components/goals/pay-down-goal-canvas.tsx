import { Landmark } from "lucide-react";
import { useEffect } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type {
	GoalLiabilityTrackingPath,
	Minor,
	Month,
} from "@/lib/contracts/common";
import {
	isTrackedByGoal,
	type PayDownGoalDto,
	type UpdatePayDownGoalInput,
} from "@/lib/contracts/goals";
import { useFormatAmount } from "@/lib/hide-amounts";
import { computePayDownProjection } from "@/lib/planning/pay-down-projection";
import { GoalCanvasActions } from "./goal-canvas-actions";
import { GoalLiabilities } from "./goal-liabilities";
import { goalSliderStep } from "./goal-slider-step";
import { payoffLabel } from "./payoff-label";
import { useKeyedDrafts } from "./use-keyed-drafts";

/** The slider reaches at least this many stops past the combined minimum. */
const SLIDER_STOPS = 60;

function KpiTile({
	label,
	value,
	detail,
}: {
	label: string;
	value: string;
	detail: string;
}) {
	return (
		<div className="rounded-lg border bg-card/50 p-3">
			<div className="text-[11px] font-medium text-muted-foreground">
				{label}
			</div>
			<div className="mt-1 text-base font-semibold tabular-nums">{value}</div>
			<div className="mt-0.5 text-[11px] text-muted-foreground">{detail}</div>
		</div>
	);
}

/** Focused canvas of one **Pay Down** **Goal**. */
export function PayDownGoalCanvas({
	goal,
	currentMonth,
	currency,
	readOnly,
	amountLocked,
	trackingPending,
	onEdit,
	onUpdate,
	onDelete,
	onPreviewMonthlyPlannedDelta,
	onSetTracking,
	onOpenLoanPlanner,
}: {
	goal: PayDownGoalDto;
	currentMonth: Month;
	currency: string;
	readOnly: boolean;
	amountLocked: boolean;
	/** Whether a tracking change is being saved. */
	trackingPending: boolean;
	onEdit: () => void;
	onUpdate: (input: UpdatePayDownGoalInput) => Promise<boolean>;
	onDelete: () => void;
	onPreviewMonthlyPlannedDelta: (delta: Minor) => void;
	onSetTracking: (
		accountId: string,
		trackingPath: GoalLiabilityTrackingPath,
	) => void;
	onOpenLoanPlanner?: (accountId: string) => void;
}) {
	const formatAmount = useFormatAmount();
	const { drafts, edit, flush } = useKeyedDrafts<Minor>((_, monthlyPlanned) =>
		onUpdate({ monthlyPlanned }),
	);
	const monthlyPlanned = drafts.monthlyPlanned ?? goal.monthlyPlanned;
	const tracked = goal.liabilities.filter(isTrackedByGoal);
	const projection = computePayDownProjection({
		debts: tracked,
		monthlyPlanned,
		currentMonth,
	});
	const { combinedMinimumPayment } = projection;
	const isActive = !goal.isArchived && !goal.isCompleted;
	const previewDelta = isActive ? monthlyPlanned - goal.monthlyPlanned : 0;
	useEffect(() => {
		onPreviewMonthlyPlannedDelta(previewDelta);
	}, [previewDelta, onPreviewMonthlyPlannedDelta]);

	const step = goalSliderStep(currency);
	// From saved values, so the track keeps its scale while dragging.
	const sliderMax = Math.max(
		combinedMinimumPayment + step * SLIDER_STOPS,
		goal.monthlyPlanned * 2,
	);
	const flushMonthlyPlanned = () => void flush("monthlyPlanned");

	return (
		<div className="space-y-4">
			<Card>
				<CardHeader className="pb-3">
					<div className="flex flex-wrap items-start justify-between gap-3">
						<div className="flex items-start gap-3">
							<div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/10 text-sky-700 dark:text-sky-300">
								<Landmark className="size-5" aria-hidden="true" />
							</div>
							<div className="space-y-1">
								<div className="flex flex-wrap items-center gap-2">
									<CardTitle className="text-lg">{goal.name}</CardTitle>
									<Badge variant="outline" data-testid="payoff-badge">
										{payoffLabel(goal, projection)}
									</Badge>
									{goal.isCompleted && (
										<Badge variant="secondary">Completed</Badge>
									)}
									{goal.isArchived && <Badge variant="outline">Archived</Badge>}
								</div>
								<p className="text-xs text-muted-foreground">
									Pay Down Goal ·{" "}
									{goal.liabilities
										.map(({ accountName }) => accountName)
										.join(", ") || "No linked liabilities"}
								</p>
							</div>
						</div>
						<GoalCanvasActions
							goal={goal}
							readOnly={readOnly}
							amountLocked={amountLocked}
							onEdit={onEdit}
							onUpdate={onUpdate}
							onDelete={onDelete}
						/>
					</div>
				</CardHeader>

				<CardContent className="space-y-4">
					<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
						<KpiTile
							label="Combined Debt"
							value={formatAmount(projection.combinedDebtBalance, currency)}
							detail={`${tracked.length} of ${goal.liabilities.length} tracked here`}
						/>
						<KpiTile
							label="Monthly Planned"
							value={formatAmount(monthlyPlanned, currency)}
							detail={
								isActive
									? "Counts in Planned Goals"
									: "Excluded from Planned Goals"
							}
						/>
						<KpiTile
							label="Combined Minimum"
							value={formatAmount(combinedMinimumPayment, currency)}
							detail="Includes escrow and fees"
						/>
						<KpiTile
							label="Est. Total Interest"
							value={
								projection.totalInterest === null
									? "—"
									: formatAmount(projection.totalInterest, currency)
							}
							detail="Until everything is paid off"
						/>
					</div>

					<div className="space-y-1.5 rounded-xl border bg-card/50 p-4">
						<div className="flex items-center justify-between text-xs">
							<label
								htmlFor={`goal-monthly-slider-${goal.id}`}
								className="font-medium text-muted-foreground"
							>
								Monthly Planned
							</label>
							<span className="font-semibold tabular-nums">
								{formatAmount(monthlyPlanned, currency)}/mo
							</span>
						</div>
						<input
							id={`goal-monthly-slider-${goal.id}`}
							type="range"
							aria-label="Monthly Planned"
							aria-valuetext={formatAmount(monthlyPlanned, currency)}
							min={combinedMinimumPayment}
							max={sliderMax}
							step={step}
							disabled={amountLocked || tracked.length === 0}
							value={Math.max(combinedMinimumPayment, monthlyPlanned)}
							onChange={(event) =>
								edit("monthlyPlanned", Number(event.target.value))
							}
							onPointerUp={flushMonthlyPlanned}
							onKeyUp={flushMonthlyPlanned}
							onBlur={flushMonthlyPlanned}
							className="w-full accent-primary disabled:cursor-not-allowed disabled:opacity-50"
						/>
						<p className="text-[11px] text-muted-foreground">
							{tracked.length === 0
								? "Track a liability in this Goal to plan its payment here."
								: projection.negativeAmortization
									? "This payment never gets ahead of interest, escrow and fees. Raise it to see a payoff date."
									: "Anything above the combined minimum goes to the highest APR first, and a paid-off debt's minimum rolls into the rest."}
						</p>
					</div>
				</CardContent>
			</Card>

			<GoalLiabilities
				goal={goal}
				currentMonth={currentMonth}
				currency={currency}
				trackingLocked={amountLocked || trackingPending || !isActive}
				onSetTracking={onSetTracking}
				onOpenLoanPlanner={onOpenLoanPlanner}
			/>
		</div>
	);
}

import { Link } from "@tanstack/react-router";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { GoalStatusBadge } from "@/components/goals/goal-status-badge";
import { payoffLabel } from "@/components/goals/payoff-label";
import { buttonVariants } from "@/components/ui/button";
import { GOAL_KIND_LABELS } from "@/lib/contracts/common";
import type {
	DashboardGoal,
	DashboardGoalsProgressPayload,
} from "@/lib/contracts/dashboard";
import {
	AMOUNT_MASK,
	useFormatAmount,
	useHideAmounts,
} from "@/lib/hide-amounts";

export function GoalsProgressBand({
	payload,
	budgetId,
	currency,
}: {
	payload: DashboardGoalsProgressPayload;
	budgetId: string;
	currency: string;
}): React.ReactElement {
	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
					{payload.goals.length} active{" "}
					{payload.goals.length === 1 ? "Goal" : "Goals"}
				</p>
				<Link
					to="/budgets/$budgetId/goals"
					params={{ budgetId }}
					className={buttonVariants({ variant: "outline", size: "sm" })}
				>
					All Goals <ArrowRight />
				</Link>
			</div>

			{payload.goals.some((goal) => goal.overAllocated) && (
				<div className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2.5 text-xs">
					<AlertTriangle
						aria-hidden="true"
						className="size-4 shrink-0 text-destructive"
					/>
					<span>Goals claim more than a funding account holds.</span>
					<Link
						to="/budgets/$budgetId/goals"
						params={{ budgetId }}
						className="font-medium underline underline-offset-2"
					>
						Review allocations
					</Link>
				</div>
			)}

			<ul className="space-y-2">
				{payload.goals.map((goal) => (
					<GoalRow key={goal.id} goal={goal} currency={currency} />
				))}
			</ul>
		</div>
	);
}

function GoalRow({
	goal,
	currency,
}: {
	goal: DashboardGoal;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	const { funding, payDown } = goal;

	return (
		<li
			aria-label={goal.name}
			className="space-y-2 rounded-lg border border-border bg-muted/40 p-2.5 text-xs"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<p className="min-w-0">
					<span className="font-semibold">{goal.name}</span>
					<span className="ml-1.5 text-muted-foreground">
						{GOAL_KIND_LABELS[goal.kind]}
					</span>
				</p>
				<div className="flex items-center gap-2">
					{goal.overAllocated && (
						<span className="font-medium text-destructive">Over-allocated</span>
					)}
					<GoalStatusBadge status={goal.status} />
				</div>
			</div>

			{funding && (
				<GoalProgressBar
					name={goal.name}
					funding={funding}
					currency={currency}
				/>
			)}

			<div className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
				{funding ? (
					<span className="font-mono">
						{formatAmount(funding.funded, currency)} of{" "}
						{formatAmount(funding.target, currency)}
					</span>
				) : (
					payDown && (
						<span className="flex flex-wrap gap-x-2">
							<span className="font-mono">
								{formatAmount(payDown.projection.combinedDebtBalance, currency)}{" "}
								left
							</span>
							<span className="text-muted-foreground">
								{payoffLabel(payDown, payDown.projection)}
							</span>
						</span>
					)
				)}
				<span className="text-muted-foreground">
					Planned{" "}
					<span className="font-mono text-foreground">
						{formatAmount(goal.monthlyPlanned, currency)}/mo
					</span>
				</span>
			</div>
		</li>
	);
}

/** Hide Amounts leaves the track empty, so it gives no ratio away. */
function GoalProgressBar({
	name,
	funding,
	currency,
}: {
	name: string;
	funding: NonNullable<DashboardGoal["funding"]>;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	const width = Math.min(100, Math.max(0, funding.progressPct));

	return (
		<div
			role="progressbar"
			aria-label={`${name} progress`}
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={hideAmounts ? undefined : width}
			aria-valuetext={
				hideAmounts
					? AMOUNT_MASK
					: `${funding.progressPct}% (${formatAmount(funding.funded, currency)} of ${formatAmount(funding.target, currency)})`
			}
			className="h-2 overflow-hidden rounded-full bg-muted"
		>
			{!hideAmounts && (
				<div
					className="h-full rounded-full bg-primary"
					style={{ width: `${width}%` }}
				/>
			)}
		</div>
	);
}

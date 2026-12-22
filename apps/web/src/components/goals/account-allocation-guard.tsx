import { AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	ACCOUNT_TYPE_LABELS,
	GOAL_ALLOCATION_MODE_LABELS,
} from "@/lib/contracts/common";
import type { AccountAllocationSummary, GoalDto } from "@/lib/contracts/goals";
import { useFormatAmount } from "@/lib/hide-amounts";
import { allocationCapacity } from "@/lib/planning/goal-allocation";
import { cn } from "@/lib/utils";

/** Slice colors by Goal position; red is left to the over-allocated state. */
const SLICE_COLORS = [
	"bg-sky-500",
	"bg-violet-500",
	"bg-amber-500",
	"bg-teal-500",
	"bg-pink-500",
	"bg-indigo-500",
	"bg-lime-600",
	"bg-cyan-600",
];

/** The compact per-account meters pinned to the bottom of the Planner Rail. */
export function AccountAllocationGuard({
	accounts,
	goals,
	currency,
	amountLocked,
	trimming,
	onTrim,
}: {
	accounts: AccountAllocationSummary[];
	goals: GoalDto[];
	currency: string;
	amountLocked: boolean;
	trimming: boolean;
	onTrim: (accountId: string) => void;
}) {
	if (accounts.length === 0) return null;
	const colorByGoal = new Map(
		goals.map(({ id }, index) => [
			id,
			SLICE_COLORS[index % SLICE_COLORS.length],
		]),
	);
	return (
		<section aria-label="Account Allocation Guard" className="space-y-2">
			<h2 className="px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
				Account Allocation Guard
			</h2>
			<ul className="space-y-2">
				{accounts.map((account) => (
					<AccountAllocationMeter
						key={account.accountId}
						account={account}
						colorByGoal={colorByGoal}
						currency={currency}
						trimDisabled={amountLocked || trimming}
						onTrim={() => onTrim(account.accountId)}
					/>
				))}
			</ul>
		</section>
	);
}

function AccountAllocationMeter({
	account,
	colorByGoal,
	currency,
	trimDisabled,
	onTrim,
}: {
	account: AccountAllocationSummary;
	colorByGoal: ReadonlyMap<string, string>;
	currency: string;
	trimDisabled: boolean;
	onTrim: () => void;
}) {
	const formatAmount = useFormatAmount();
	const isOver = account.overAllocated > 0;
	const capacity = allocationCapacity(account.accountBalance);
	// An over-allocated meter is scaled to the claims, so the overflow shows
	// past the marker at the account's balance.
	const scale = Math.max(capacity, account.allocatedTotal, 1);

	return (
		<li
			aria-label={account.accountName}
			className={cn(
				"rounded-lg border bg-card p-2.5 text-xs",
				isOver && "border-destructive/50 bg-destructive/5",
			)}
		>
			<div className="flex items-start justify-between gap-2">
				<div className="min-w-0">
					<div className="truncate font-medium">{account.accountName}</div>
					<div className="text-[11px] text-muted-foreground">
						{ACCOUNT_TYPE_LABELS[account.accountType]} ·{" "}
						<span className="tabular-nums">
							{formatAmount(account.accountBalance, currency)}
						</span>
					</div>
				</div>
				{isOver ? (
					<Badge variant="destructive" className="shrink-0 gap-1 tabular-nums">
						<AlertTriangle className="size-3" aria-hidden="true" />
						Over-Allocated {formatAmount(account.overAllocated, currency)}
					</Badge>
				) : (
					<span className="shrink-0 tabular-nums text-muted-foreground">
						{formatAmount(account.unallocated, currency)} free
					</span>
				)}
			</div>

			<div
				role="img"
				aria-label={`${formatAmount(account.allocatedTotal, currency)} allocated of ${formatAmount(account.accountBalance, currency)}`}
				className="relative mt-2 flex h-2 w-full overflow-hidden rounded-full bg-muted"
			>
				{account.slices.map((slice) => (
					<div
						key={slice.goalId}
						title={`${slice.goalName}: ${formatAmount(slice.amount, currency)}`}
						style={{ width: `${(slice.amount / scale) * 100}%` }}
						className={cn("h-full", colorByGoal.get(slice.goalId))}
					/>
				))}
				{isOver && (
					<div
						style={{ left: `${(capacity / scale) * 100}%` }}
						className="absolute inset-y-0 right-0 border-l-2 border-destructive bg-destructive/40"
					/>
				)}
			</div>

			{account.slices.length > 0 && (
				<ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px]">
					{account.slices.map((slice) => (
						<li key={slice.goalId} className="inline-flex items-center gap-1">
							<span
								aria-hidden="true"
								className={cn(
									"size-2 shrink-0 rounded-full",
									colorByGoal.get(slice.goalId),
								)}
							/>
							<span className="text-muted-foreground">{slice.goalName}</span>
							<span className="font-medium tabular-nums">
								{formatAmount(slice.amount, currency)}
							</span>
							{slice.allocationMode === "full_balance" && (
								<span className="rounded bg-muted px-1 text-[10px] text-muted-foreground">
									{GOAL_ALLOCATION_MODE_LABELS.full_balance}
								</span>
							)}
						</li>
					))}
				</ul>
			)}

			{isOver && (
				<Button
					type="button"
					size="sm"
					variant="destructive"
					disabled={trimDisabled}
					onClick={onTrim}
					aria-label={`Trim to fit ${account.accountName}`}
					className="mt-2 h-7 w-full text-xs"
				>
					Trim to fit
				</Button>
			)}
		</li>
	);
}

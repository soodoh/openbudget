import { useId } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
	ACCOUNT_TYPE_LABELS,
	type GoalAllocationMode,
	type Minor,
} from "@/lib/contracts/common";
import type {
	AccountAllocationSummary,
	SaveUpGoalDto,
	SetFundAllocationInput,
} from "@/lib/contracts/goals";
import { useFormatAmount } from "@/lib/hide-amounts";
import {
	allocationCapacity,
	effectiveAllocation,
	safeAllocationHeadroom,
} from "@/lib/planning/goal-allocation";
import { cn } from "@/lib/utils";
import type { KeyedDrafts } from "./use-keyed-drafts";

/** Width of the browser's range thumb, whose center stops half of it short of each end. */
const THUMB_PX = 16;

export interface FundAllocationRowData {
	account: AccountAllocationSummary;
	allocationMode: GoalAllocationMode;
	savedAmount: Minor;
	/** What the Goal claims with any unsaved edit applied. */
	amount: Minor;
}

/** One row per eligible account, with unsaved edits applied. */
export function fundAllocationRows(
	goal: SaveUpGoalDto,
	accounts: AccountAllocationSummary[],
	drafts: KeyedDrafts<SetFundAllocationInput>,
): FundAllocationRowData[] {
	return accounts.map((account) => {
		const saved = goal.allocations.find(
			({ accountId }) => accountId === account.accountId,
		);
		const savedAmount = saved?.amount ?? 0;
		const draft = drafts[account.accountId];
		return {
			account,
			allocationMode:
				draft?.allocationMode ?? saved?.allocationMode ?? "fixed_amount",
			savedAmount,
			amount: draft
				? effectiveAllocation(draft, account.accountBalance)
				: savedAmount,
		};
	});
}

/**
 * The amount a slider stop stands for. Stops rarely land on the exact safe
 * headroom or the end of the track, so the nearest one reaches it.
 */
function amountAtStop(
	stop: Minor,
	track: { step: Minor; max: Minor; headroom: Minor },
): Minor {
	if (stop === 0) return 0;
	if (Math.abs(stop - track.headroom) < track.step / 2) return track.headroom;
	return stop + track.step > track.max ? track.max : stop;
}

export function FundAllocations({
	goal,
	rows,
	currency,
	sliderStep,
	amountLocked,
	onEdit,
	onFlush,
}: {
	goal: SaveUpGoalDto;
	rows: FundAllocationRowData[];
	currency: string;
	sliderStep: Minor;
	amountLocked: boolean;
	onEdit: (accountId: string, input: SetFundAllocationInput) => void;
	onFlush: (accountId: string) => void;
}) {
	return (
		<Card>
			<CardHeader className="pb-2">
				<CardTitle className="text-sm">
					<h2>Fund Allocations</h2>
				</CardTitle>
				<p className="text-xs text-muted-foreground">
					{goal.isArchived
						? "Archived Goals keep their allocations but don't claim account balances."
						: "The tick on each slider marks 100% safe capacity: the most this Goal can claim before the account is over-allocated."}
				</p>
			</CardHeader>
			<CardContent className="space-y-3 text-xs">
				{rows.length === 0 ? (
					<p className="text-muted-foreground">
						Add a checking, savings, cash or investment account to fund this
						Goal.
					</p>
				) : (
					rows.map((row) => (
						<FundAllocationRow
							key={row.account.accountId}
							goalId={goal.id}
							row={row}
							currency={currency}
							sliderStep={sliderStep}
							amountLocked={amountLocked}
							onEdit={(input) => onEdit(row.account.accountId, input)}
							onFlush={() => onFlush(row.account.accountId)}
						/>
					))
				)}
			</CardContent>
		</Card>
	);
}

function FundAllocationRow({
	goalId,
	row: { account, allocationMode, savedAmount, amount },
	currency,
	sliderStep,
	amountLocked,
	onEdit,
	onFlush,
}: {
	goalId: string;
	row: FundAllocationRowData;
	currency: string;
	sliderStep: Minor;
	amountLocked: boolean;
	onEdit: (input: SetFundAllocationInput) => void;
	onFlush: () => void;
}) {
	const formatAmount = useFormatAmount();
	const headroomId = useId();
	const capacity = allocationCapacity(account.accountBalance);
	const headroom = safeAllocationHeadroom(account, goalId);
	const overflow = Math.max(0, amount - headroom);
	// A saved fixed amount can exceed a balance that has since dropped.
	const max = Math.max(capacity, savedAmount);
	const step = Math.min(sliderStep, Math.max(1, Math.floor(max / 100)));
	const tickRatio = max > 0 ? headroom / max : 0;
	const isFullBalance = allocationMode === "full_balance";

	return (
		<fieldset
			aria-label={account.accountName}
			className={cn(
				"min-w-0 space-y-2 rounded-lg border p-3",
				overflow > 0 && "border-destructive/50 bg-destructive/5",
			)}
		>
			<div className="flex flex-wrap items-start justify-between gap-2">
				<div className="min-w-0">
					<div className="font-medium">
						{account.accountName}{" "}
						<span className="font-normal text-muted-foreground">
							· {ACCOUNT_TYPE_LABELS[account.accountType]}
						</span>
					</div>
					<p id={headroomId} className="text-[11px] text-muted-foreground">
						Safe headroom{" "}
						<span className="font-medium tabular-nums text-foreground">
							{formatAmount(headroom, currency)}
						</span>{" "}
						of {formatAmount(account.accountBalance, currency)}
						{overflow > 0 && (
							<span className="font-medium text-destructive">
								{" "}
								· {formatAmount(overflow, currency)} over safe capacity
							</span>
						)}
					</p>
				</div>
				<div className="flex items-center gap-3">
					<output className="font-semibold tabular-nums">
						{formatAmount(amount, currency)}
					</output>
					<Label className="flex items-center gap-1.5 text-xs font-normal">
						<input
							type="checkbox"
							role="switch"
							className="size-4 accent-primary"
							checked={isFullBalance}
							aria-checked={isFullBalance}
							disabled={amountLocked}
							onChange={(event) => {
								onEdit(
									event.target.checked
										? { allocationMode: "full_balance" }
										: {
												allocationMode: "fixed_amount",
												allocatedAmount: capacity,
											},
								);
								onFlush();
							}}
						/>
						Full Account Balance
					</Label>
				</div>
			</div>

			<div className="relative flex h-5 items-center">
				<input
					type="range"
					aria-label={`Allocate from ${account.accountName}`}
					aria-describedby={headroomId}
					aria-valuetext={formatAmount(amount, currency)}
					min={0}
					max={max}
					step={step}
					disabled={amountLocked || max === 0}
					value={amount}
					onChange={(event) =>
						onEdit({
							allocationMode: "fixed_amount",
							allocatedAmount: amountAtStop(Number(event.target.value), {
								step,
								max,
								headroom,
							}),
						})
					}
					onPointerUp={onFlush}
					onKeyUp={onFlush}
					onBlur={onFlush}
					className="m-0 w-full accent-primary disabled:cursor-not-allowed disabled:opacity-50"
				/>
				<span
					data-testid="safe-capacity-tick"
					title={`100% safe capacity: ${formatAmount(headroom, currency)}`}
					style={{
						left: `calc(${THUMB_PX / 2}px + (100% - ${THUMB_PX}px) * ${tickRatio})`,
					}}
					className={cn(
						"pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 rounded-full",
						overflow > 0 ? "bg-destructive" : "bg-emerald-600",
					)}
				/>
			</div>
		</fieldset>
	);
}

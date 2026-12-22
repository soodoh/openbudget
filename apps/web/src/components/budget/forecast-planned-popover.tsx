import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import type { Minor, Month } from "@/lib/contracts/common";
import type {
	ForecastOverwrittenMonths,
	ForecastPlanTarget,
} from "@/lib/contracts/forecast";
import { formatMinorForInput } from "@/lib/currency";
import {
	AMOUNT_MASK,
	useAmountEditsLocked,
	useFormatAmount,
} from "@/lib/hide-amounts";
import { usePreviewForecastPlanned } from "@/lib/hooks/use-forecast";
import { evaluateMinorExpression } from "@/lib/math-expression";
import { cn } from "@/lib/utils";
import {
	formatOverwrittenMonthsLabel,
	formatShortMonth,
} from "./forecast-focused-views";

export function formatSignedForecastAmount(
	amount: Minor,
	currency: string,
	formatAmount: (minor: number, currency: string) => string,
	hideAmounts: boolean,
): string {
	if (hideAmounts) return AMOUNT_MASK;
	if (amount > 0) return `+${formatAmount(amount, currency)}`;
	return formatAmount(amount, currency);
}

interface ForecastPlannedPopoverProps {
	budgetId: string;
	target: ForecastPlanTarget;
	label: string;
	month: Month;
	currency: string;
	currentPlanned: Minor;
	readOnly: boolean;
	pending: boolean;
	includeMonthInAriaLabel?: boolean;
	compact?: boolean;
	onSave: (input: {
		target: ForecastPlanTarget;
		month: Month;
		amount: Minor;
		applyToFuture: boolean;
	}) => Promise<boolean>;
}

const LOCKED_COLLISION_AVOIDANCE = {
	side: "none",
	align: "shift",
	fallbackAxisSide: "none",
} as const;

export function ForecastPlannedPopover({
	budgetId,
	target,
	label,
	month,
	currency,
	currentPlanned,
	readOnly,
	pending,
	includeMonthInAriaLabel = false,
	compact = false,
	onSave,
}: ForecastPlannedPopoverProps) {
	const inputId = useId();
	const triggerRef = useRef<HTMLButtonElement | null>(null);
	const amountLocked = useAmountEditsLocked(readOnly);
	const formatAmount = useFormatAmount();
	const [open, setOpen] = useState(false);
	const [lockedSide, setLockedSide] = useState<"bottom" | "top">("bottom");
	const [draft, setDraft] = useState("");
	const [applyToFuture, setApplyToFuture] = useState(false);
	const [overwritten, setOverwritten] = useState<
		ForecastOverwrittenMonths | undefined
	>(undefined);
	const preview = usePreviewForecastPlanned(budgetId);

	if (amountLocked && open) {
		setOpen(false);
	}

	const parsedAmount = evaluateMinorExpression(draft, currency);
	const validAmount =
		parsedAmount !== null && parsedAmount >= 0 ? parsedAmount : null;
	const formattedDisplay = formatAmount(currentPlanned, currency);
	const monthLabel = formatShortMonth(month, true);
	const ariaLabel = includeMonthInAriaLabel
		? `Edit Planned for ${label} (${monthLabel}): ${formattedDisplay}`
		: `Edit Planned for ${label}: ${formattedDisplay}`;
	const overwriteSubLabel = formatOverwrittenMonthsLabel(overwritten, month);
	const hasOverwrites = (overwritten?.count ?? 0) > 0;

	function handleOpenChange(nextOpen: boolean) {
		if (nextOpen) {
			if (amountLocked) return;
			const rect = triggerRef.current?.getBoundingClientRect();
			const preferTop =
				rect !== undefined &&
				window.innerHeight - rect.bottom < 240 &&
				rect.top > 240;
			setLockedSide(preferTop ? "top" : "bottom");
			setDraft(formatMinorForInput(currentPlanned, currency));
			setApplyToFuture(false);
			setOverwritten(undefined);
			preview.mutate(
				{
					target,
					month,
					amount: currentPlanned,
					applyToFuture: true,
				},
				{
					onSuccess: (res) => setOverwritten(res.overwrittenMonths),
				},
			);
		}
		setOpen(nextOpen);
	}

	return (
		<Popover open={open} onOpenChange={handleOpenChange}>
			<PopoverTrigger
				render={
					<button
						ref={triggerRef}
						type="button"
						disabled={amountLocked}
						aria-label={ariaLabel}
						onClick={(event) => event.stopPropagation()}
						className={cn(
							"rounded-md border border-transparent text-right font-medium tabular-nums transition-colors hover:border-border hover:bg-muted/70 focus-visible:border-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60",
							compact
								? "w-full px-1.5 py-0.5 text-xs"
								: "w-full px-2 py-1 text-sm",
						)}
					>
						{formattedDisplay}
					</button>
				}
			/>
			<PopoverContent
				side={lockedSide}
				align="end"
				collisionAvoidance={LOCKED_COLLISION_AVOIDANCE}
				className="w-76 p-3 duration-0 data-open:animate-none data-closed:animate-none"
				onClick={(event) => event.stopPropagation()}
			>
				<form
					className="space-y-2.5"
					onSubmit={async (event) => {
						event.preventDefault();
						if (validAmount === null || pending) return;
						const ok = await onSave({
							target,
							month,
							amount: validAmount,
							applyToFuture,
						});
						if (ok) setOpen(false);
					}}
				>
					<div className="flex items-center justify-between gap-2">
						<span className="truncate text-xs font-semibold">{label}</span>
						<span className="shrink-0 text-[11px] text-muted-foreground">
							{monthLabel}
						</span>
					</div>
					<div className="space-y-1">
						<Label htmlFor={inputId} className="sr-only">
							{`Planned amount for ${label}`}
						</Label>
						<Input
							id={inputId}
							autoFocus
							value={draft}
							aria-label={`Planned amount for ${label}`}
							aria-invalid={validAmount === null}
							onChange={(event) => setDraft(event.target.value)}
							placeholder="Amount or math (e.g. 250+40)"
							className="h-8 text-right tabular-nums"
						/>
						<p
							className={cn(
								"h-4 truncate text-[11px] leading-4",
								validAmount === null
									? "text-destructive"
									: "text-muted-foreground",
							)}
						>
							{validAmount === null
								? "Enter a non-negative amount or math expression."
								: `Evaluates to ${formatAmount(validAmount, currency)}`}
						</p>
					</div>
					<label className="flex cursor-pointer items-start gap-2 rounded-md border border-border/60 bg-muted/40 p-2 text-xs">
						<input
							type="checkbox"
							checked={applyToFuture}
							onChange={(event) => setApplyToFuture(event.target.checked)}
							className="mt-0.5 size-3.5 shrink-0 rounded accent-primary"
						/>
						<span className="min-w-0 flex-1">
							<span className="block h-4 truncate font-medium leading-4">
								Apply to future months
							</span>
							<span
								className={cn(
									"block h-4 truncate text-[11px] leading-4",
									applyToFuture && hasOverwrites
										? "font-medium text-amber-700 dark:text-amber-300"
										: "text-muted-foreground",
								)}
							>
								{overwriteSubLabel}
							</span>
						</span>
					</label>
					<div className="flex justify-end gap-1.5">
						<Button
							type="button"
							variant="outline"
							size="xs"
							disabled={pending}
							onClick={() => setOpen(false)}
						>
							Cancel
						</Button>
						<Button
							type="submit"
							size="xs"
							disabled={pending || validAmount === null}
						>
							{pending ? "Saving…" : "Save Planned"}
						</Button>
					</div>
				</form>
			</PopoverContent>
		</Popover>
	);
}

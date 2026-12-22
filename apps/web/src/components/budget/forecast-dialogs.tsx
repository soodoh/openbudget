import { ArrowRightLeft, Wand2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import {
	FORECAST_QUICK_FILL_SOURCE_LABELS,
	FORECAST_QUICK_FILL_SOURCES,
	type ForecastQuickFillSource,
	lastDayOfMonth,
	type Minor,
	type Month,
} from "@/lib/contracts/common";
import {
	type ForecastMonthRow,
	type ForecastPlanTarget,
	type ForecastQuickFillResult,
	forecastPlanTargetKey,
} from "@/lib/contracts/forecast";
import { isSpendFromGoal } from "@/lib/contracts/goals";
import type { TransactionDto } from "@/lib/contracts/ledger";
import {
	useAmountEditsLocked,
	useFormatAmount,
	useHideAmounts,
} from "@/lib/hide-amounts";
import {
	useForecastQuickFill,
	useMoveForecastRollover,
	usePreviewForecastQuickFill,
} from "@/lib/hooks/use-forecast";
import { useTransactions } from "@/lib/hooks/use-transactions";
import { evaluateMinorExpression } from "@/lib/math-expression";
import { formatShortMonth } from "./forecast-focused-views";
import { formatSignedForecastAmount } from "./forecast-planned-popover";

export function ForecastQuickFillMenu({
	budgetId,
	month,
	currency,
	readOnly,
	target,
	label = "Quick-Fill",
	size = "sm",
	onError,
}: {
	budgetId: string;
	month: Month;
	currency: string;
	readOnly: boolean;
	target?: ForecastPlanTarget;
	label?: string;
	size?: "xs" | "sm";
	onError: (error: Error) => void;
}) {
	const amountLocked = useAmountEditsLocked(readOnly);
	const formatAmount = useFormatAmount();
	const [open, setOpen] = useState(false);
	const [applyToFuture, setApplyToFuture] = useState(false);
	const [previewResult, setPreviewResult] =
		useState<ForecastQuickFillResult | null>(null);
	const preview = usePreviewForecastQuickFill(budgetId);
	const apply = useForecastQuickFill(budgetId);

	if (amountLocked && open) {
		setOpen(false);
	}

	function handleSelectSource(source: ForecastQuickFillSource) {
		preview.mutate(
			{ month, source, target, applyToFuture },
			{
				onSuccess: (res) => setPreviewResult(res),
				onError,
			},
		);
	}

	function handleConfirmApply() {
		if (!previewResult) return;
		apply.mutate(
			{
				month: previewResult.month,
				source: previewResult.source,
				target,
				applyToFuture: previewResult.applyToFuture,
			},
			{
				onSuccess: () => {
					setPreviewResult(null);
					setOpen(false);
				},
				onError,
			},
		);
	}

	return (
		<Popover
			open={open}
			onOpenChange={(next) => {
				if (next) {
					if (amountLocked) return;
					setPreviewResult(null);
					setApplyToFuture(false);
				}
				setOpen(next);
			}}
		>
			<PopoverTrigger
				render={
					<Button
						variant="outline"
						size={size}
						disabled={amountLocked}
						className="gap-1.5"
					>
						<Wand2 className="size-3.5" aria-hidden="true" />
						<span>{label}</span>
					</Button>
				}
			/>
			<PopoverContent
				align="end"
				className="w-80 p-3"
				onClick={(event) => event.stopPropagation()}
			>
				{previewResult ? (
					<div className="space-y-2.5 text-xs">
						<div>
							<div className="font-semibold">
								{`Confirm Quick-Fill (${FORECAST_QUICK_FILL_SOURCE_LABELS[previewResult.source]})`}
							</div>
							<p className="text-[11px] text-muted-foreground">
								{previewResult.applyToFuture
									? `Updates ${formatShortMonth(month, true)} and future months.`
									: `Updates ${formatShortMonth(month, true)} only.`}
							</p>
						</div>
						<ul className="max-h-48 space-y-1 overflow-auto rounded-md border bg-muted/30 p-2">
							{previewResult.rows.map((row) => (
								<li
									key={forecastPlanTargetKey(row.target)}
									className="flex items-center justify-between gap-2"
								>
									<span className="truncate font-medium">{row.name}</span>
									<span className="shrink-0 tabular-nums text-muted-foreground">
										{`${formatAmount(row.currentPlanned, currency)} → `}
										<strong className="text-foreground">
											{formatAmount(row.planned, currency)}
										</strong>
									</span>
								</li>
							))}
						</ul>
						<div className="flex justify-end gap-1.5">
							<Button
								type="button"
								variant="outline"
								size="xs"
								disabled={apply.isPending}
								onClick={() => setPreviewResult(null)}
							>
								Back
							</Button>
							<Button
								type="button"
								size="xs"
								disabled={apply.isPending || previewResult.rows.length === 0}
								onClick={handleConfirmApply}
							>
								{apply.isPending ? "Applying…" : "Apply Quick-Fill"}
							</Button>
						</div>
					</div>
				) : (
					<div className="space-y-2.5">
						<div>
							<div className="text-xs font-semibold">
								{`Quick-Fill ${formatShortMonth(month, true)} Planned`}
							</div>
							<p className="text-[11px] text-muted-foreground">
								{target
									? "Populate this row's Planned amount."
									: "Populate Planned for every row in the active layout, including rows hidden by the current view."}
							</p>
						</div>
						<div className="space-y-1">
							{FORECAST_QUICK_FILL_SOURCES.map((source) => (
								<button
									key={source}
									type="button"
									disabled={preview.isPending}
									onClick={() => handleSelectSource(source)}
									className="flex w-full items-center justify-between rounded-md border border-transparent px-2.5 py-1.5 text-left text-xs font-medium transition-colors hover:border-border hover:bg-muted disabled:opacity-50"
								>
									<span>{FORECAST_QUICK_FILL_SOURCE_LABELS[source]}</span>
								</button>
							))}
						</div>
						<Separator />
						<label className="flex cursor-pointer items-center gap-2 text-xs">
							<input
								type="checkbox"
								checked={applyToFuture}
								onChange={(event) => setApplyToFuture(event.target.checked)}
								className="size-3.5 rounded accent-primary"
							/>
							<span>Apply to future months</span>
						</label>
					</div>
				)}
			</PopoverContent>
		</Popover>
	);
}

export function ForecastMoveRolloverDialog({
	budgetId,
	open,
	onOpenChange,
	month,
	currency,
	readOnly,
	activeRolloverRows,
	defaultFromTarget,
	onError,
}: {
	budgetId: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	month: Month;
	currency: string;
	readOnly: boolean;
	activeRolloverRows: readonly ForecastMonthRow[];
	defaultFromTarget?: ForecastPlanTarget;
	onError: (error: Error) => void;
}) {
	const fromSelectId = useId();
	const toSelectId = useId();
	const amountInputId = useId();
	const amountLocked = useAmountEditsLocked(readOnly);
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	const moveRollover = useMoveForecastRollover(budgetId);

	const defaultFromKey = defaultFromTarget
		? forecastPlanTargetKey(defaultFromTarget)
		: "";
	const [fromKey, setFromKey] = useState(defaultFromKey);
	const [toKey, setToKey] = useState("");
	const [amountDraft, setAmountDraft] = useState("");

	useEffect(() => {
		if (!open) return;
		setFromKey(defaultFromKey);
		setToKey("");
		setAmountDraft("");
	}, [open, defaultFromKey]);

	useEffect(() => {
		if (amountLocked && open) {
			onOpenChange(false);
		}
	}, [amountLocked, open, onOpenChange]);

	const effectiveFromRow =
		activeRolloverRows.find(
			(row) => forecastPlanTargetKey(row.target) === fromKey,
		) ?? activeRolloverRows[0];
	const effectiveFromKey = effectiveFromRow
		? forecastPlanTargetKey(effectiveFromRow.target)
		: "";
	const effectiveToRow =
		activeRolloverRows.find(
			(row) =>
				forecastPlanTargetKey(row.target) === toKey &&
				forecastPlanTargetKey(row.target) !== effectiveFromKey,
		) ??
		activeRolloverRows.find(
			(row) => forecastPlanTargetKey(row.target) !== effectiveFromKey,
		);
	const effectiveToKey = effectiveToRow
		? forecastPlanTargetKey(effectiveToRow.target)
		: "";

	const parsedAmount = evaluateMinorExpression(amountDraft, currency);
	const validAmount =
		parsedAmount !== null && parsedAmount !== 0 ? parsedAmount : null;

	return (
		<Dialog
			open={open && !amountLocked}
			onOpenChange={(next) => {
				if (!moveRollover.isPending) onOpenChange(next);
			}}
		>
			<DialogContent className="sm:max-w-md">
				<DialogHeader>
					<DialogTitle className="flex items-center gap-2">
						<ArrowRightLeft className="size-4" aria-hidden="true" />
						{`Move Rollover (${formatShortMonth(month, true)})`}
					</DialogTitle>
					<DialogDescription>
						Transfer Rollover balance between active Rollover rows without
						creating ledger transactions or altering Left to Budget.
					</DialogDescription>
				</DialogHeader>
				{activeRolloverRows.length < 2 ? (
					<p className="text-sm text-muted-foreground">
						Enable Rollover on at least two active rows in this month to move
						Rollover between them.
					</p>
				) : (
					<form
						className="space-y-3"
						onSubmit={(event) => {
							event.preventDefault();
							if (
								!effectiveFromRow ||
								!effectiveToRow ||
								validAmount === null ||
								moveRollover.isPending
							) {
								return;
							}
							moveRollover.mutate(
								{
									from: effectiveFromRow.target,
									to: effectiveToRow.target,
									month,
									amount: validAmount,
								},
								{
									onSuccess: () => onOpenChange(false),
									onError,
								},
							);
						}}
					>
						<div className="space-y-1">
							<Label htmlFor={fromSelectId}>From Rollover row</Label>
							<select
								id={fromSelectId}
								value={effectiveFromKey}
								onChange={(event) => setFromKey(event.target.value)}
								className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
							>
								{activeRolloverRows.map((row) => {
									const key = forecastPlanTargetKey(row.target);
									return (
										<option key={key} value={key}>
											{`${row.name} (Remaining: ${formatSignedForecastAmount(row.remaining, currency, formatAmount, hideAmounts)})`}
										</option>
									);
								})}
							</select>
						</div>
						<div className="space-y-1">
							<Label htmlFor={toSelectId}>To Rollover row</Label>
							<select
								id={toSelectId}
								value={effectiveToKey}
								onChange={(event) => setToKey(event.target.value)}
								className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
							>
								{activeRolloverRows
									.filter(
										(row) =>
											forecastPlanTargetKey(row.target) !== effectiveFromKey,
									)
									.map((row) => {
										const key = forecastPlanTargetKey(row.target);
										return (
											<option key={key} value={key}>
												{`${row.name} (Remaining: ${formatSignedForecastAmount(row.remaining, currency, formatAmount, hideAmounts)})`}
											</option>
										);
									})}
							</select>
						</div>
						<div className="space-y-1">
							<Label htmlFor={amountInputId}>
								{`Move amount (${currency})`}
							</Label>
							<Input
								id={amountInputId}
								value={amountDraft}
								onChange={(event) => setAmountDraft(event.target.value)}
								placeholder="Amount or math (e.g. 50 or 120/2)"
							/>
						</div>
						<DialogFooter>
							<Button
								type="button"
								variant="outline"
								onClick={() => onOpenChange(false)}
							>
								Cancel
							</Button>
							<Button
								type="submit"
								disabled={validAmount === null || moveRollover.isPending}
							>
								{moveRollover.isPending ? "Moving…" : "Confirm Move Rollover"}
							</Button>
						</DialogFooter>
					</form>
				)}
			</DialogContent>
		</Dialog>
	);
}

/**
 * What a transaction adds to the Actual of these Categories, or null when it
 * adds nothing. Like Actual, it leaves out **Spend from Goal** purchases.
 */
export function transactionAmountForCategories(
	txn: TransactionDto,
	categoryIds: ReadonlySet<string>,
	uncategorizedOnly: boolean,
): Minor | null {
	if (txn.entryKind !== "normal" || txn.isHidden || isSpendFromGoal(txn))
		return null;
	if (uncategorizedOnly) {
		if (txn.transferTransactionId !== null) return null;
		if (txn.splits.length > 0) {
			const matching = txn.splits.filter(
				(s) =>
					s.categoryId === null &&
					s.transferTransactionId === null &&
					!isSpendFromGoal(s),
			);
			if (matching.length === 0) return null;
			return matching.reduce((sum, s) => sum + s.amount, 0);
		}
		return txn.categoryId === null ? txn.amount : null;
	}
	if (txn.splits.length > 0) {
		const matching = txn.splits.filter(
			(s) =>
				s.categoryId !== null &&
				categoryIds.has(s.categoryId) &&
				!isSpendFromGoal(s),
		);
		if (matching.length === 0) return null;
		return matching.reduce((sum, s) => sum + s.amount, 0);
	}
	if (txn.categoryId !== null && categoryIds.has(txn.categoryId)) {
		return txn.amount;
	}
	return null;
}

export function ForecastTransactionDrilldown({
	budgetId,
	month,
	currency,
	categoryIds,
	uncategorizedOnly = false,
}: {
	budgetId: string;
	month: Month;
	currency: string;
	categoryIds: readonly string[];
	uncategorizedOnly?: boolean;
}) {
	const formatAmount = useFormatAmount();
	const sortedCategoryIds = [...new Set(categoryIds)].sort();
	const drilldownScopeKey = `${budgetId}:${month}:${
		uncategorizedOnly ? "uncategorized" : sortedCategoryIds.join(",")
	}`;
	const [scopeKey, setScopeKey] = useState(drilldownScopeKey);
	const [cursors, setCursors] = useState<string[]>([]);
	let activeCursors = cursors;
	if (scopeKey !== drilldownScopeKey) {
		setScopeKey(drilldownScopeKey);
		setCursors([]);
		activeCursors = [];
	}
	const hasQueryTarget = uncategorizedOnly || sortedCategoryIds.length > 0;
	const { data, isPending, isError } = useTransactions(
		budgetId,
		{
			...(uncategorizedOnly
				? { uncategorized: true }
				: sortedCategoryIds.length === 1
					? { categoryId: sortedCategoryIds[0] }
					: { categoryIds: sortedCategoryIds }),
			onBudget: true,
			entryKind: "normal",
			startDate: `${month}-01`,
			endDate: lastDayOfMonth(month),
			isHidden: false,
			cursor: activeCursors.at(-1),
		},
		hasQueryTarget,
	);
	const idSet = new Set(categoryIds);
	const rows = (data?.transactions ?? []).flatMap((txn) => {
		const amount = transactionAmountForCategories(
			txn,
			idSet,
			uncategorizedOnly,
		);
		return amount === null ? [] : [{ txn, amount }];
	});
	const nextCursor = data?.nextCursor;

	if (!uncategorizedOnly && categoryIds.length === 0) {
		return (
			<p className="text-xs text-muted-foreground">
				No categories in this row yet.
			</p>
		);
	}

	return (
		<div className="space-y-2 text-xs">
			{isPending && (
				<p className="text-muted-foreground">Loading transactions…</p>
			)}
			{isError && (
				<p role="alert" className="text-destructive">
					Could not load transactions for this month.
				</p>
			)}
			{data &&
				(rows.length === 0 ? (
					<p className="text-muted-foreground">No transactions this month.</p>
				) : (
					<ul className="max-h-48 divide-y overflow-auto rounded-md border bg-background px-2.5 py-1">
						{rows.map(({ txn, amount }) => (
							<li
								key={txn.id}
								className="flex items-center justify-between gap-2 py-1.5"
							>
								<span className="min-w-0 truncate">
									<span className="font-medium">
										{txn.payeeName || txn.memo || txn.accountName}
									</span>
									<span className="ml-2 text-[11px] text-muted-foreground">
										{txn.date}
									</span>
								</span>
								<span className="shrink-0 font-medium tabular-nums">
									{formatAmount(amount, currency)}
								</span>
							</li>
						))}
					</ul>
				))}
			{(activeCursors.length > 0 || Boolean(nextCursor)) && (
				<div className="flex gap-1.5">
					<Button
						type="button"
						size="xs"
						variant="outline"
						disabled={activeCursors.length === 0}
						onClick={() => setCursors((prev) => prev.slice(0, -1))}
					>
						Previous
					</Button>
					<Button
						type="button"
						size="xs"
						variant="outline"
						disabled={!nextCursor}
						onClick={() => {
							if (nextCursor) setCursors((prev) => [...prev, nextCursor]);
						}}
					>
						Next
					</Button>
				</div>
			)}
		</div>
	);
}

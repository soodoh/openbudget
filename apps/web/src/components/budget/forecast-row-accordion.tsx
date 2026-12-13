import { RefreshCw } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	BUDGETING_SCOPE_LABELS,
	BUDGETING_SCOPES,
	FLEX_BUCKET_LABELS,
	FLEX_BUCKETS,
	type ForecastLayout,
	isValidMonth,
	type Month,
} from "@/lib/contracts/common";
import {
	type ForecastMonthRow,
	type ForecastPlanTarget,
	type ForecastStructureGroup,
	forecastPlanTargetKey,
	type RolloverSettings,
} from "@/lib/contracts/forecast";
import { formatMinorForInput } from "@/lib/currency";
import {
	useAmountEditsLocked,
	useFormatAmount,
	useHideAmounts,
} from "@/lib/hide-amounts";
import {
	useResetForecastRollover,
	useSetBudgetingScope,
	useSetFlexBucket,
	useSetForecastRollover,
} from "@/lib/hooks/use-forecast";
import { evaluateMinorExpression } from "@/lib/math-expression";
import { cn } from "@/lib/utils";
import {
	ForecastQuickFillMenu,
	ForecastTransactionDrilldown,
} from "./forecast-dialogs";
import {
	categoryIdsForTarget,
	formatShortMonth,
} from "./forecast-focused-views";
import { formatSignedForecastAmount } from "./forecast-planned-popover";

export function ForecastRowAccordion({
	budgetId,
	row,
	month,
	currency,
	layout,
	groups,
	rolloverSettings,
	isPlannedRowInActiveLayout,
	activeRolloverRowCount,
	readOnly,
	onOpenMoveRollover,
	onError,
}: {
	budgetId: string;
	row: ForecastMonthRow;
	month: Month;
	currency: string;
	layout: ForecastLayout;
	groups: readonly ForecastStructureGroup[];
	rolloverSettings: Readonly<Record<string, RolloverSettings>>;
	isPlannedRowInActiveLayout: boolean;
	activeRolloverRowCount: number;
	readOnly: boolean;
	onOpenMoveRollover: (fromTarget: ForecastPlanTarget) => void;
	onError: (error: Error) => void;
}) {
	const startMonthId = useId();
	const startBalanceId = useId();
	const resetBalanceId = useId();
	const amountLocked = useAmountEditsLocked(readOnly);
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();

	const targetKey = forecastPlanTargetKey(row.target);
	const savedRollover = rolloverSettings[targetKey];
	const isRolloverEnabled = savedRollover?.enabled ?? false;
	const activeEarlierPeriod = savedRollover?.earlierPeriods.find(
		(period) => period.startMonth <= month && month < period.endMonth,
	);
	const inCurrentSpan =
		savedRollover?.startMonth !== null &&
		savedRollover?.startMonth !== undefined &&
		savedRollover.startMonth <= month &&
		(savedRollover.disabledFromMonth === null ||
			month < savedRollover.disabledFromMonth) &&
		(savedRollover.enabled || savedRollover.disabledFromMonth !== null);

	const activeSpanStartMonth = inCurrentSpan
		? savedRollover.startMonth
		: (activeEarlierPeriod?.startMonth ?? null);
	const activeSpanStartBalance = inCurrentSpan
		? savedRollover.startBalance
		: (activeEarlierPeriod?.startBalance ?? 0);
	const activeSpanEndMonth = inCurrentSpan
		? savedRollover.disabledFromMonth
		: (activeEarlierPeriod?.endMonth ?? null);

	const scheduledFutureStartMonth =
		!row.rolloverActive &&
		isRolloverEnabled &&
		savedRollover?.startMonth &&
		month < savedRollover.startMonth
			? savedRollover.startMonth
			: null;

	const syncedStartMonth = row.rolloverActive
		? (activeSpanStartMonth ?? month)
		: (scheduledFutureStartMonth ?? month);
	const syncedStartBalance = formatMinorForInput(
		row.rolloverActive
			? activeSpanStartBalance
			: scheduledFutureStartMonth
				? (savedRollover?.startBalance ?? 0)
				: 0,
		currency,
	);
	const rolloverSyncKey = `${targetKey}:${month}:${row.rolloverActive}:${isRolloverEnabled}:${syncedStartMonth}:${syncedStartBalance}`;

	const rolloverStatusNote =
		row.rolloverActive && activeSpanEndMonth !== null
			? `Active in ${formatShortMonth(month, true)} · Off from ${formatShortMonth(activeSpanEndMonth, true)}`
			: scheduledFutureStartMonth !== null
				? `Inactive in ${formatShortMonth(month, true)} · Starts ${formatShortMonth(scheduledFutureStartMonth, true)}`
				: !row.rolloverActive &&
						!isRolloverEnabled &&
						savedRollover?.disabledFromMonth &&
						month >= savedRollover.disabledFromMonth
					? `Off since ${formatShortMonth(savedRollover.disabledFromMonth, true)}`
					: null;

	const [lastSyncKey, setLastSyncKey] = useState(rolloverSyncKey);
	const [startMonthDraft, setStartMonthDraft] = useState(syncedStartMonth);
	const [startBalanceDraft, setStartBalanceDraft] =
		useState(syncedStartBalance);
	if (lastSyncKey !== rolloverSyncKey) {
		setLastSyncKey(rolloverSyncKey);
		setStartMonthDraft(syncedStartMonth);
		setStartBalanceDraft(syncedStartBalance);
	}
	const [resetBalanceDraft, setResetBalanceDraft] = useState("");
	const [showTransactions, setShowTransactions] = useState(true);

	const setFlexBucket = useSetFlexBucket(budgetId);
	const setBudgetingScope = useSetBudgetingScope(budgetId);
	const setRollover = useSetForecastRollover(budgetId);
	const resetRollover = useResetForecastRollover(budgetId);

	const parentGroup = row.groupId
		? groups.find((group) => group.id === row.groupId)
		: undefined;
	const canSetFlexBucket =
		row.groupKind === "expense" && row.target.kind !== "flex_budget";
	const canToggleGroupScope =
		parentGroup !== undefined && parentGroup.kind === "expense";
	const canConfigureRollover =
		row.groupKind === "expense" &&
		isPlannedRowInActiveLayout &&
		(row.target.kind !== "flex_budget" || layout === "flex");

	const parsedStartBalance = evaluateMinorExpression(
		startBalanceDraft,
		currency,
	);
	const parsedResetBalance = evaluateMinorExpression(
		resetBalanceDraft,
		currency,
	);

	const drilldownCategoryIds = categoryIdsForTarget(row.target, groups);

	return (
		<section
			aria-label={`${row.name} settings`}
			className="space-y-3 border-t border-border/60 bg-muted/25 px-4 py-3 text-xs md:px-6"
		>
			<div className="flex flex-wrap items-center justify-between gap-2.5">
				<div className="flex flex-wrap items-center gap-2">
					{canSetFlexBucket && row.target.kind !== "flex_budget" && (
						<fieldset
							aria-label={`Flex Bucket for ${row.name}`}
							className="inline-flex flex-wrap items-center gap-1"
						>
							<span className="mr-1 font-medium text-muted-foreground">
								Flex Bucket:
							</span>
							{FLEX_BUCKETS.map((bucket) => {
								const active = row.flexBucket === bucket;
								return (
									<Button
										key={bucket}
										type="button"
										size="xs"
										variant={active ? "secondary" : "outline"}
										aria-pressed={active}
										disabled={readOnly || setFlexBucket.isPending}
										onClick={() => {
											if (row.target.kind === "flex_budget") return;
											setFlexBucket.mutate(
												{ target: row.target, bucket },
												{ onError },
											);
										}}
									>
										{FLEX_BUCKET_LABELS[bucket]}
									</Button>
								);
							})}
						</fieldset>
					)}

					{canToggleGroupScope && parentGroup && (
						<div className="inline-flex items-center gap-1.5">
							<span className="font-medium text-muted-foreground">
								{`${parentGroup.name} scope:`}
							</span>
							{BUDGETING_SCOPES.map((scope) => {
								const active = parentGroup.budgetingScope === scope;
								return (
									<Button
										key={scope}
										type="button"
										size="xs"
										variant={active ? "secondary" : "outline"}
										aria-pressed={active}
										disabled={readOnly || setBudgetingScope.isPending}
										onClick={() => {
											if (active) return;
											setBudgetingScope.mutate(
												{ groupId: parentGroup.id, scope },
												{ onError },
											);
										}}
									>
										{BUDGETING_SCOPE_LABELS[scope]}
									</Button>
								);
							})}
						</div>
					)}
				</div>

				<div className="flex flex-wrap items-center gap-2">
					{isPlannedRowInActiveLayout && (
						<ForecastQuickFillMenu
							budgetId={budgetId}
							month={month}
							currency={currency}
							readOnly={readOnly}
							target={row.target}
							label="Quick-Fill Row"
							size="xs"
							onError={onError}
						/>
					)}
					<Button
						type="button"
						size="xs"
						variant="ghost"
						onClick={() => setShowTransactions((prev) => !prev)}
					>
						{showTransactions ? "Hide Transactions" : "Show Transactions"}
					</Button>
				</div>
			</div>

			{canConfigureRollover && (
				<div className="flex flex-wrap items-center gap-2 rounded-md border bg-background/80 p-2.5">
					<span className="font-medium text-muted-foreground">Rollover:</span>
					<Button
						type="button"
						size="xs"
						variant={row.rolloverActive ? "default" : "outline"}
						aria-pressed={row.rolloverActive}
						aria-label={`Toggle Rollover for ${row.name}`}
						disabled={amountLocked || setRollover.isPending}
						onClick={() => {
							if (amountLocked) return;
							if (row.rolloverActive) {
								setRollover.mutate(
									{
										target: row.target,
										enabled: false,
										disabledFromMonth: month,
									},
									{ onError },
								);
							} else {
								const nextStartMonth =
									scheduledFutureStartMonth !== null
										? month
										: isValidMonth(startMonthDraft)
											? startMonthDraft
											: month;
								setStartMonthDraft(nextStartMonth);
								setRollover.mutate(
									{
										target: row.target,
										enabled: true,
										startMonth: nextStartMonth,
										startBalance: parsedStartBalance ?? 0,
									},
									{ onError },
								);
							}
						}}
						className="gap-1"
					>
						<RefreshCw className="size-3" aria-hidden="true" />
						<span>{row.rolloverActive ? "Rollover On" : "Rollover Off"}</span>
					</Button>

					{rolloverStatusNote && (
						<span className="text-[11px] font-medium text-muted-foreground">
							{rolloverStatusNote}
						</span>
					)}

					<label
						htmlFor={startMonthId}
						className="inline-flex items-center gap-1"
					>
						<span className="text-muted-foreground">Start month</span>
						<Input
							id={startMonthId}
							aria-label={`Rollover start month for ${row.name}`}
							value={startMonthDraft}
							disabled={amountLocked || setRollover.isPending}
							onChange={(event) => setStartMonthDraft(event.target.value)}
							placeholder="YYYY-MM"
							className="h-7 w-24 px-2 text-xs tabular-nums"
						/>
					</label>

					{!hideAmounts && (
						<label
							htmlFor={startBalanceId}
							className="inline-flex items-center gap-1"
						>
							<span className="text-muted-foreground">Starting balance</span>
							<Input
								id={startBalanceId}
								aria-label={`Rollover starting balance for ${row.name}`}
								value={startBalanceDraft}
								disabled={amountLocked || setRollover.isPending}
								onChange={(event) => setStartBalanceDraft(event.target.value)}
								placeholder="0.00"
								className="h-7 w-24 px-2 text-right text-xs tabular-nums"
							/>
						</label>
					)}

					<Button
						type="button"
						size="xs"
						variant="outline"
						disabled={
							amountLocked ||
							setRollover.isPending ||
							!isValidMonth(startMonthDraft) ||
							parsedStartBalance === null
						}
						onClick={() => {
							if (
								!isValidMonth(startMonthDraft) ||
								parsedStartBalance === null
							) {
								return;
							}
							setRollover.mutate(
								{
									target: row.target,
									enabled: true,
									startMonth: startMonthDraft,
									startBalance: parsedStartBalance,
								},
								{ onError },
							);
						}}
					>
						Save Rollover
					</Button>

					{row.rolloverActive && (
						<div className="ml-auto flex flex-wrap items-center gap-1.5">
							<span
								className={cn(
									"text-[11px] font-medium tabular-nums",
									!hideAmounts && row.rolloverCarry < 0
										? "text-red-600 dark:text-red-400"
										: "text-muted-foreground",
								)}
							>
								{`Carry: ${formatSignedForecastAmount(row.rolloverCarry, currency, formatAmount, hideAmounts)}`}
							</span>
							<Button
								type="button"
								size="xs"
								variant="outline"
								disabled={amountLocked || activeRolloverRowCount < 2}
								onClick={() => onOpenMoveRollover(row.target)}
							>
								Move Rollover
							</Button>
							<Button
								type="button"
								size="xs"
								variant="outline"
								disabled={amountLocked || resetRollover.isPending}
								onClick={() =>
									resetRollover.mutate(
										{ target: row.target, month, balance: 0 },
										{ onError },
									)
								}
							>
								Reset Rollover
							</Button>
							{!hideAmounts && (
								<div className="inline-flex items-center gap-1">
									<label htmlFor={resetBalanceId} className="sr-only">
										{`Custom Reset Rollover balance for ${row.name}`}
									</label>
									<Input
										id={resetBalanceId}
										aria-label={`Custom Reset Rollover balance for ${row.name}`}
										value={resetBalanceDraft}
										disabled={amountLocked || resetRollover.isPending}
										onChange={(event) =>
											setResetBalanceDraft(event.target.value)
										}
										placeholder="Custom reset"
										className="h-7 w-24 px-2 text-right text-xs tabular-nums"
									/>
									{resetBalanceDraft.trim() !== "" && (
										<Button
											type="button"
											size="xs"
											variant="outline"
											disabled={
												amountLocked ||
												resetRollover.isPending ||
												parsedResetBalance === null
											}
											onClick={() => {
												if (parsedResetBalance === null) return;
												resetRollover.mutate(
													{
														target: row.target,
														month,
														balance: parsedResetBalance,
													},
													{
														onSuccess: () => setResetBalanceDraft(""),
														onError,
													},
												);
											}}
										>
											Set Carry
										</Button>
									)}
								</div>
							)}
						</div>
					)}
				</div>
			)}

			{row.children && row.children.length > 0 && (
				<div className="rounded-md border bg-background/80 p-2.5">
					<div className="mb-1.5 text-[11px] font-semibold text-muted-foreground">
						Rolled-up Child Categories (Group-Level Budgeting)
					</div>
					<div className="flex flex-wrap gap-3">
						{row.children.map((child) => (
							<span key={child.categoryId} className="tabular-nums">
								<span className="text-muted-foreground">{`${child.name}: `}</span>
								<strong className="font-semibold">
									{formatAmount(child.actual, currency)}
								</strong>
							</span>
						))}
					</div>
				</div>
			)}

			{showTransactions && (
				<div className="space-y-1.5">
					<div className="text-[11px] font-semibold text-muted-foreground">
						Month Transactions
					</div>
					<ForecastTransactionDrilldown
						budgetId={budgetId}
						month={month}
						currency={currency}
						categoryIds={drilldownCategoryIds}
					/>
				</div>
			)}
		</section>
	);
}

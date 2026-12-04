/**
 * THROWAWAY PROTOTYPE VARIANT C — do not merge to main.
 * Structure: Master-Detail Planner Rail + Deeply Focused Detail Canvas.
 * Left Rail lists Save Up Goals, Pay Down Goals, Individual Loans/Cards, and the
 * Multi-Debt Strategy Arena; clicking any item focuses the right canvas (with
 * clean list -> detail drill-in on mobile).
 */
import {
	AlertTriangle,
	ArrowLeft,
	CreditCard,
	Flame,
	Landmark,
	Link2,
	ShieldAlert,
	Snowflake,
	Sparkles,
	TrendingDown,
	Unlink,
} from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import {
	type ComputedGoalsView,
	type ComputedMultiDebtSim,
	type ComputedSingleLoanSim,
	formatApr,
	formatDurationMonths,
	formatMonthOffset,
	type GoalsPrototypeActions,
	type GoalsPrototypeState,
} from "./prototype-goals-data";
import {
	AccountAllocationMeter,
	DoubleCountGuardBanner,
	fmtCompactMoney,
	fmtMoney,
	GOAL_ACCENT,
	GoalIcon,
	GoalProjectionSparkChart,
	GoalStatusBadge,
	PayoffComparisonChart,
	SingleLoanAmortizationChart,
	ZeroBasedGoalsNotice,
} from "./prototype-goals-shared";

interface VariantProps {
	state: GoalsPrototypeState;
	goalsView: ComputedGoalsView;
	singleLoan: ComputedSingleLoanSim;
	multiDebt: ComputedMultiDebtSim;
	actions: GoalsPrototypeActions;
}

type Selection =
	| { kind: "save-up"; id: string }
	| { kind: "pay-down"; id: string }
	| { kind: "loan"; id: string }
	| { kind: "strategy-arena" };

export function GoalsVariantC({
	state,
	goalsView,
	singleLoan,
	multiDebt,
	actions,
}: VariantProps) {
	const [selection, setSelection] = useState<Selection>({
		kind: "save-up",
		id: "goal-remodel",
	});
	const [mobileShowDetail, setMobileShowDetail] = useState(false);
	const [arenaMonth, setArenaMonth] = useState(12);
	const [singleTab, setSingleTab] = useState<"extra" | "lump" | "target-date">(
		"extra",
	);

	const readOnly = state.role === "viewer";

	// Ensure selection stays valid when switching to Zero-Based mode or resolving goals
	const effectiveSelection: Selection =
		state.budgetMode === "zero-based" &&
		(selection.kind === "save-up" || selection.kind === "pay-down")
			? { kind: "strategy-arena" }
			: selection.kind === "pay-down" &&
					!goalsView.payDownGoals.some((g) => g.goal.id === selection.id)
				? { kind: "strategy-arena" }
				: selection;

	function pick(next: Selection) {
		setSelection(next);
		if (next.kind === "loan") {
			actions.updateSingleLoanSim({ debtId: next.id });
		}
		setMobileShowDetail(true);
	}

	const selectedSaveUp =
		effectiveSelection.kind === "save-up"
			? goalsView.saveUpGoals.find((g) => g.goal.id === effectiveSelection.id)
			: undefined;

	const selectedPayDown =
		effectiveSelection.kind === "pay-down"
			? goalsView.payDownGoals.find((g) => g.goal.id === effectiveSelection.id)
			: undefined;

	const maxArenaMonths = Math.max(
		multiDebt.avalanche.totalMonths,
		multiDebt.snowball.totalMonths,
		1,
	);
	const clampedArenaMonth = Math.min(arenaMonth, maxArenaMonths);
	const avSnapshot =
		multiDebt.avalanche.series[
			Math.min(
				clampedArenaMonth,
				Math.max(0, multiDebt.avalanche.series.length - 1),
			)
		];
	const sbSnapshot =
		multiDebt.snowball.series[
			Math.min(
				clampedArenaMonth,
				Math.max(0, multiDebt.snowball.series.length - 1),
			)
		];

	return (
		<div className="space-y-4">
			<div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
				<div>
					<h1 className="text-lg font-semibold tracking-tight sm:text-xl">
						Master-Detail Planner & Strategy Arena
					</h1>
					<p className="text-xs text-muted-foreground">
						Variant C: YNAB-style persistent planner rail focusing one Goal,
						Loan, or Multi-Debt Strategy at a time with live capacity sliders
						and a time-scrubbable payoff arena.
					</p>
				</div>
				{state.budgetMode === "forecast" &&
					goalsView.doubleCountConflicts.length === 0 && (
						<Button
							size="sm"
							variant="outline"
							disabled={readOnly}
							onClick={actions.triggerMortgageDoubleCountDemo}
							className="h-7 gap-1 self-start text-xs sm:self-auto"
						>
							<ShieldAlert className="size-3.5 text-amber-600" />
							Test Double-Count Guard
						</Button>
					)}
			</div>

			{state.budgetMode === "forecast" && (
				<DoubleCountGuardBanner
					conflicts={goalsView.doubleCountConflicts}
					currency={state.currency}
					hideAmounts={state.hideAmounts}
					readOnly={readOnly}
					onResolveToGoal={actions.resolveDoubleCountToGoal}
					onResolveToExpense={actions.resolveDoubleCountToExpense}
				/>
			)}

			<div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
				{/* LEFT MASTER RAIL */}
				<aside
					className={cn(
						"space-y-4 lg:col-span-4",
						mobileShowDetail && "hidden lg:block",
					)}
				>
					<Card className="overflow-hidden">
						<CardContent className="divide-y p-0 text-xs">
							{/* Save Up Goals Group (Forecast only) */}
							{state.budgetMode === "forecast" && (
								<div className="p-2.5">
									<div className="mb-1.5 flex items-center justify-between px-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
										<span>Save Up Goals</span>
										<span>Funded</span>
									</div>
									<div className="space-y-1">
										{goalsView.saveUpGoals.map((item) => {
											const isSelected =
												effectiveSelection.kind === "save-up" &&
												effectiveSelection.id === item.goal.id;
											return (
												<button
													key={item.goal.id}
													type="button"
													onClick={() =>
														pick({ kind: "save-up", id: item.goal.id })
													}
													className={cn(
														"flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors",
														isSelected
															? "bg-primary text-primary-foreground"
															: "hover:bg-muted/60",
													)}
												>
													<div className="flex min-w-0 items-center gap-2">
														<span
															className={cn(
																"size-2 shrink-0 rounded-full",
																isSelected
																	? "bg-primary-foreground"
																	: GOAL_ACCENT[item.goal.accentColor].dot,
															)}
														/>
														<div className="min-w-0">
															<div className="flex items-center gap-1 truncate font-medium">
																{item.goal.name}
																{item.hasOverAllocatedAccount && (
																	<AlertTriangle
																		className={cn(
																			"size-3 shrink-0",
																			isSelected
																				? "text-amber-300"
																				: "text-red-500",
																		)}
																	/>
																)}
															</div>
															<div
																className={cn(
																	"text-[10px]",
																	isSelected
																		? "text-primary-foreground/75"
																		: "text-muted-foreground",
																)}
															>
																{item.progressPct}% ·{" "}
																{fmtCompactMoney(
																	item.goal.monthlyPlannedMinor,
																	state.currency,
																	state.hideAmounts,
																)}
																/mo
															</div>
														</div>
													</div>
													<span className="shrink-0 font-semibold tabular-nums">
														{fmtCompactMoney(
															item.netFundedMinor,
															state.currency,
															state.hideAmounts,
														)}
													</span>
												</button>
											);
										})}
									</div>
								</div>
							)}

							{/* Pay Down Goals Group (Forecast only) */}
							{state.budgetMode === "forecast" && (
								<div className="p-2.5">
									<div className="mb-1.5 flex items-center justify-between px-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
										<span>Pay Down Goals</span>
										<span>Planned</span>
									</div>
									<div className="space-y-1">
										{goalsView.payDownGoals.map((pd) => {
											const isSelected =
												effectiveSelection.kind === "pay-down" &&
												effectiveSelection.id === pd.goal.id;
											return (
												<button
													key={pd.goal.id}
													type="button"
													onClick={() =>
														pick({ kind: "pay-down", id: pd.goal.id })
													}
													className={cn(
														"flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors",
														isSelected
															? "bg-primary text-primary-foreground"
															: "hover:bg-muted/60",
													)}
												>
													<div className="min-w-0">
														<div className="flex items-center gap-1 truncate font-medium">
															{pd.goal.name}
															{pd.hasDoubleCountConflict && (
																<ShieldAlert className="size-3 text-amber-500" />
															)}
														</div>
														<div
															className={cn(
																"text-[10px]",
																isSelected
																	? "text-primary-foreground/75"
																	: "text-muted-foreground",
															)}
														>
															Payoff {pd.projectedPayoffLabel}
														</div>
													</div>
													<span className="shrink-0 font-semibold tabular-nums">
														{fmtCompactMoney(
															pd.goal.monthlyPlannedMinor,
															state.currency,
															state.hideAmounts,
														)}
														/mo
													</span>
												</button>
											);
										})}
									</div>
								</div>
							)}

							{/* Multi-Debt Strategy Arena */}
							<div className="p-2.5">
								<div className="mb-1.5 px-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
									Loan Planner (Shared)
								</div>
								<button
									type="button"
									onClick={() => pick({ kind: "strategy-arena" })}
									className={cn(
										"mb-2 flex w-full items-center justify-between rounded-lg border px-2.5 py-2.5 text-left transition-colors",
										effectiveSelection.kind === "strategy-arena"
											? "border-emerald-600 bg-emerald-600 text-white"
											: "border-emerald-500/30 bg-emerald-500/5 hover:bg-emerald-500/10",
									)}
								>
									<div className="flex items-center gap-2">
										<TrendingDown className="size-4 shrink-0" />
										<div>
											<div className="font-semibold">
												Avalanche vs. Snowball Arena
											</div>
											<div
												className={cn(
													"text-[10px]",
													effectiveSelection.kind === "strategy-arena"
														? "text-white/80"
														: "text-muted-foreground",
												)}
											>
												{multiDebt.selectedDebts.length} debts · Free{" "}
												{multiDebt.avalanche.debtFreeLabel}
											</div>
										</div>
									</div>
									<Sparkles className="size-3.5 shrink-0" />
								</button>

								<div className="space-y-1">
									{state.debts.map((debt) => {
										const isSelected =
											effectiveSelection.kind === "loan" &&
											effectiveSelection.id === debt.id;
										return (
											<button
												key={debt.id}
												type="button"
												onClick={() => pick({ kind: "loan", id: debt.id })}
												className={cn(
													"flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors",
													isSelected
														? "bg-primary text-primary-foreground"
														: "hover:bg-muted/60",
												)}
											>
												<div className="flex min-w-0 items-center gap-2">
													{debt.isCreditCard ? (
														<CreditCard className="size-3.5 shrink-0 opacity-75" />
													) : (
														<Landmark className="size-3.5 shrink-0 opacity-75" />
													)}
													<div className="min-w-0">
														<div className="truncate font-medium">
															{debt.name}
														</div>
														<div
															className={cn(
																"text-[10px]",
																isSelected
																	? "text-primary-foreground/75"
																	: "text-muted-foreground",
															)}
														>
															{formatApr(debt.aprBps)} APR · {debt.kind}
														</div>
													</div>
												</div>
												<span className="shrink-0 font-semibold tabular-nums">
													{fmtCompactMoney(
														debt.balanceMinor,
														state.currency,
														state.hideAmounts,
													)}
												</span>
											</button>
										);
									})}
								</div>
							</div>
						</CardContent>
					</Card>

					{/* Pinned Account Capacity Mini-Summary */}
					{state.budgetMode === "forecast" && (
						<div className="space-y-2">
							<div className="px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
								Account Allocation Guard
							</div>
							{goalsView.accountAllocations.map((aa) => (
								<AccountAllocationMeter
									key={aa.account.id}
									item={aa}
									currency={state.currency}
									hideAmounts={state.hideAmounts}
									readOnly={readOnly}
									onTrim={() => actions.trimOverAllocation(aa.account.id)}
									compact
								/>
							))}
						</div>
					)}
				</aside>

				{/* RIGHT FOCUSED CANVAS */}
				<section
					className={cn(
						"space-y-4 lg:col-span-8",
						!mobileShowDetail && "hidden lg:block",
					)}
				>
					{/* Mobile drill-back bar */}
					<div className="lg:hidden">
						<Button
							size="sm"
							variant="ghost"
							onClick={() => setMobileShowDetail(false)}
							className="h-8 gap-1.5 px-2 text-xs"
						>
							<ArrowLeft className="size-3.5" />
							Back to Goals & Loans list
						</Button>
					</div>

					{state.budgetMode === "zero-based" && (
						<ZeroBasedGoalsNotice
							onSwitchToForecast={() => actions.setBudgetMode("forecast")}
						/>
					)}

					{/* 1. SAVE UP GOAL FOCUSED CANVAS */}
					{selectedSaveUp && (
						<div className="space-y-4">
							<Card>
								<CardHeader className="pb-3">
									<div className="flex flex-wrap items-start justify-between gap-2">
										<div className="flex items-center gap-3">
											<div
												className={cn(
													"flex size-10 items-center justify-center rounded-xl",
													GOAL_ACCENT[selectedSaveUp.goal.accentColor].softBg,
													GOAL_ACCENT[selectedSaveUp.goal.accentColor].text,
												)}
											>
												<GoalIcon
													icon={selectedSaveUp.goal.icon}
													className="size-5"
												/>
											</div>
											<div>
												<CardTitle className="text-lg">
													{selectedSaveUp.goal.name}
												</CardTitle>
												<div className="text-xs text-muted-foreground">
													Target{" "}
													{fmtMoney(
														selectedSaveUp.goal.targetMinor,
														state.currency,
														state.hideAmounts,
													)}{" "}
													by{" "}
													{formatMonthOffset(
														selectedSaveUp.goal.targetMonthOffset,
													)}{" "}
													({selectedSaveUp.monthsRemaining} months)
												</div>
											</div>
										</div>
										<GoalStatusBadge status={selectedSaveUp.status} />
									</div>
								</CardHeader>

								<CardContent className="space-y-4 text-xs">
									<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
										<div className="rounded-lg bg-muted/40 p-2.5">
											<div className="text-[10px] text-muted-foreground">
												Net Funded
											</div>
											<div className="mt-0.5 text-base font-semibold tabular-nums">
												{fmtMoney(
													selectedSaveUp.netFundedMinor,
													state.currency,
													state.hideAmounts,
												)}
											</div>
										</div>
										<div className="rounded-lg bg-muted/40 p-2.5">
											<div className="text-[10px] text-muted-foreground">
												Monthly Planned
											</div>
											<div className="mt-0.5 text-base font-semibold tabular-nums">
												{fmtMoney(
													selectedSaveUp.goal.monthlyPlannedMinor,
													state.currency,
													state.hideAmounts,
												)}
											</div>
										</div>
										<div className="rounded-lg bg-muted/40 p-2.5">
											<div className="text-[10px] text-muted-foreground">
												Projected at Target
											</div>
											<div className="mt-0.5 text-base font-semibold tabular-nums">
												{fmtMoney(
													selectedSaveUp.projectedAtTargetMinor,
													state.currency,
													state.hideAmounts,
												)}
											</div>
										</div>
										<div className="rounded-lg bg-muted/40 p-2.5">
											<div className="text-[10px] text-muted-foreground">
												Spend from Goal
											</div>
											<div className="mt-0.5 text-base font-semibold tabular-nums text-sky-700 dark:text-sky-300">
												−
												{fmtMoney(
													selectedSaveUp.spendFromGoalMinor,
													state.currency,
													state.hideAmounts,
												)}
											</div>
										</div>
									</div>

									{/* Growth + Monthly Plan Controls + Projection Chart */}
									<div className="grid grid-cols-1 gap-4 rounded-xl border bg-card/50 p-3 sm:grid-cols-12">
										<div className="space-y-3 sm:col-span-5">
											<div className="space-y-1">
												<div className="flex justify-between">
													<span className="text-muted-foreground">
														Monthly Planned
													</span>
													<span className="font-semibold tabular-nums">
														{fmtMoney(
															selectedSaveUp.goal.monthlyPlannedMinor,
															state.currency,
															state.hideAmounts,
														)}
													</span>
												</div>
												<input
													type="range"
													min={0}
													max={200000}
													step={2500}
													disabled={readOnly}
													value={selectedSaveUp.goal.monthlyPlannedMinor}
													onChange={(e) =>
														actions.setSaveUpPlanned(
															selectedSaveUp.goal.id,
															Number(e.target.value),
														)
													}
													className="w-full accent-primary"
												/>
											</div>

											<div className="space-y-1">
												<div className="flex justify-between">
													<span className="text-muted-foreground">
														Expected Annual Growth
													</span>
													<span className="font-semibold tabular-nums">
														{(
															selectedSaveUp.goal.annualGrowthRateBps / 100
														).toFixed(1)}
														%
													</span>
												</div>
												<input
													type="range"
													min={0}
													max={1200}
													step={50}
													disabled={readOnly}
													value={selectedSaveUp.goal.annualGrowthRateBps}
													onChange={(e) =>
														actions.setSaveUpGrowthRate(
															selectedSaveUp.goal.id,
															Number(e.target.value),
														)
													}
													className="w-full accent-primary"
												/>
											</div>
										</div>
										<div className="sm:col-span-7">
											<GoalProjectionSparkChart
												item={selectedSaveUp}
												currency={state.currency}
												hideAmounts={state.hideAmounts}
											/>
										</div>
									</div>
								</CardContent>
							</Card>

							{/* Interactive Capacity-Aware Fund Allocation Sliders */}
							<Card>
								<CardHeader className="pb-2">
									<CardTitle className="text-sm">
										Fund Allocations (Drag past the safe capacity tick to test
										over-allocation)
									</CardTitle>
								</CardHeader>
								<CardContent className="space-y-3 text-xs">
									{goalsView.accountAllocations.map((aa) => {
										const existing = selectedSaveUp.goal.allocations.find(
											(a) => a.accountId === aa.account.id,
										);
										const currentVal = existing
											? existing.fullBalance
												? aa.account.balanceMinor
												: existing.amountMinor
											: 0;
										const otherGoalsOnAccount =
											aa.allocatedTotalMinor - currentVal;
										const safeMaxForThisGoal = Math.max(
											0,
											aa.account.balanceMinor - otherGoalsOnAccount,
										);
										const safePct = Math.min(
											100,
											(safeMaxForThisGoal /
												Math.max(1, aa.account.balanceMinor)) *
												100,
										);

										return (
											<div
												key={aa.account.id}
												className={cn(
													"space-y-2 rounded-lg border p-3",
													aa.overAllocatedMinor > 0 &&
														currentVal > 0 &&
														"border-red-500/50 bg-red-500/5",
												)}
											>
												<div className="flex flex-wrap items-center justify-between gap-2">
													<div>
														<span className="font-semibold">
															{aa.account.name}
														</span>
														<span className="ml-2 text-[11px] text-muted-foreground">
															Safe headroom for this goal:{" "}
															<strong className="tabular-nums text-foreground">
																{fmtMoney(
																	safeMaxForThisGoal,
																	state.currency,
																	state.hideAmounts,
																)}
															</strong>{" "}
															(of{" "}
															{fmtCompactMoney(
																aa.account.balanceMinor,
																state.currency,
																state.hideAmounts,
															)}
															)
														</span>
													</div>
													<div className="flex items-center gap-2">
														<span className="font-semibold tabular-nums">
															{fmtMoney(
																currentVal,
																state.currency,
																state.hideAmounts,
															)}
														</span>
														<Button
															size="sm"
															variant={
																existing?.fullBalance ? "default" : "outline"
															}
															disabled={readOnly}
															onClick={() =>
																actions.toggleFullAccountBalance(
																	selectedSaveUp.goal.id,
																	aa.account.id,
																)
															}
															className="h-6 px-2 text-[10px]"
														>
															{existing?.fullBalance
																? "Full Balance ✓"
																: "Full Balance"}
														</Button>
													</div>
												</div>

												<div className="relative pt-1">
													<input
														type="range"
														aria-label={`Allocate from ${aa.account.name}`}
														min={0}
														max={aa.account.balanceMinor}
														step={10000}
														disabled={readOnly}
														value={currentVal}
														onChange={(e) =>
															actions.setAllocation(
																selectedSaveUp.goal.id,
																aa.account.id,
																Number(e.target.value),
															)
														}
														className="w-full accent-primary"
													/>
													{/* Safe capacity tick */}
													<div
														style={{ left: `${safePct}%` }}
														className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-emerald-600/80"
														title="Safe capacity boundary before over-allocating account"
													/>
												</div>
											</div>
										);
									})}
								</CardContent>
							</Card>

							{/* Spend from Goal & Contributions for this Goal */}
							<Card>
								<CardHeader className="pb-2">
									<CardTitle className="text-sm">
										Spend from Goal & Contributions ({selectedSaveUp.goal.name})
									</CardTitle>
								</CardHeader>
								<CardContent className="divide-y p-0 text-xs">
									{state.transactions.map((tx) => {
										const linkedHere =
											tx.linkedGoalId === selectedSaveUp.goal.id;
										const isOutflow = tx.amountMinor < 0;
										return (
											<div
												key={tx.id}
												className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"
											>
												<div>
													<div className="font-medium">{tx.payee}</div>
													<div className="text-[11px] text-muted-foreground">
														{tx.date} · {tx.accountName}
														{tx.isCreditCard &&
															linkedHere &&
															" · Credit card spend excluded from May Actual"}
													</div>
												</div>
												<div className="flex items-center gap-2">
													<span className="font-semibold tabular-nums">
														{fmtMoney(
															tx.amountMinor,
															state.currency,
															state.hideAmounts,
														)}
													</span>
													<Button
														size="sm"
														variant={linkedHere ? "secondary" : "outline"}
														disabled={readOnly}
														onClick={() =>
															actions.linkTransaction(
																tx.id,
																linkedHere ? null : selectedSaveUp.goal.id,
																linkedHere
																	? "none"
																	: isOutflow
																		? "spend-from-goal"
																		: "contribution",
															)
														}
														className="h-7 gap-1 px-2 text-[11px]"
													>
														{linkedHere ? (
															<>
																<Unlink className="size-3" /> Unlink
															</>
														) : (
															<>
																<Link2 className="size-3" />
																{isOutflow ? "Spend from Goal" : "Credit Goal"}
															</>
														)}
													</Button>
												</div>
											</div>
										);
									})}
								</CardContent>
							</Card>
						</div>
					)}

					{/* 2. PAY DOWN GOAL FOCUSED CANVAS */}
					{selectedPayDown && (
						<Card>
							<CardHeader>
								<div className="flex items-center justify-between">
									<div>
										<CardTitle className="text-lg">
											{selectedPayDown.goal.name}
										</CardTitle>
										<p className="text-xs text-muted-foreground">
											Pay Down Goal · Backed by{" "}
											{selectedPayDown.debts.map((d) => d.name).join(", ")}
										</p>
									</div>
									<Badge variant="outline">
										Payoff {selectedPayDown.projectedPayoffLabel}
									</Badge>
								</div>
							</CardHeader>
							<CardContent className="space-y-4 text-xs">
								<div className="space-y-2 rounded-lg border p-3">
									<div className="flex items-center justify-between">
										<span className="font-medium">
											Monthly Planned Payment (feeds Planned Goals in Left to
											Budget)
										</span>
										<span className="text-base font-semibold tabular-nums">
											{fmtMoney(
												selectedPayDown.goal.monthlyPlannedMinor,
												state.currency,
												state.hideAmounts,
											)}
											/mo
										</span>
									</div>
									<input
										type="range"
										min={selectedPayDown.totalMinPaymentMinor}
										max={selectedPayDown.totalMinPaymentMinor + 150000}
										step={2500}
										disabled={readOnly}
										value={Math.max(
											selectedPayDown.totalMinPaymentMinor,
											selectedPayDown.goal.monthlyPlannedMinor,
										)}
										onChange={(e) =>
											actions.setPayDownPlanned(
												selectedPayDown.goal.id,
												Number(e.target.value),
											)
										}
										className="w-full accent-primary"
									/>
									<div className="flex justify-between text-[11px] text-muted-foreground">
										<span>
											Combined minimum:{" "}
											{fmtMoney(
												selectedPayDown.totalMinPaymentMinor,
												state.currency,
												state.hideAmounts,
											)}
										</span>
										<span>
											Est. total interest:{" "}
											{fmtMoney(
												selectedPayDown.projectedTotalInterestMinor,
												state.currency,
												state.hideAmounts,
											)}
										</span>
									</div>
								</div>

								<div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 p-3">
									<span>
										Transfers to linked liabilities are treated as{" "}
										<strong>non-expense transfers</strong> so they never
										double-count against expense Categories.
									</span>
									{selectedPayDown.debts[0] && (
										<Button
											size="sm"
											onClick={() =>
												pick({ kind: "loan", id: selectedPayDown.debts[0].id })
											}
											className="h-7 text-xs"
										>
											Open Single-Loan Simulator →
										</Button>
									)}
								</div>
							</CardContent>
						</Card>
					)}

					{/* 3. SINGLE LOAN FOCUSED CANVAS */}
					{effectiveSelection.kind === "loan" && (
						<div className="space-y-4">
							<Card>
								<CardHeader className="pb-3">
									<div className="flex flex-wrap items-start justify-between gap-2">
										<div>
											<CardTitle className="text-lg">
												{singleLoan.debt.name}
											</CardTitle>
											<p className="text-xs text-muted-foreground">
												{singleLoan.debt.kind} · {singleLoan.debt.institution} ·{" "}
												{formatApr(singleLoan.debt.aprBps)} APR · Due day{" "}
												{singleLoan.debt.dueDay}
											</p>
										</div>
										<div className="text-right">
											<div className="text-lg font-semibold tabular-nums text-rose-600 dark:text-rose-400">
												{fmtMoney(
													singleLoan.debt.balanceMinor,
													state.currency,
													state.hideAmounts,
												)}
											</div>
											<div className="text-[11px] text-muted-foreground">
												Min{" "}
												{fmtMoney(
													singleLoan.debt.minPaymentMinor,
													state.currency,
													state.hideAmounts,
												)}
												/mo
												{singleLoan.debt.escrowMinor > 0 &&
													` (incl. ${fmtCompactMoney(singleLoan.debt.escrowMinor, state.currency, state.hideAmounts)} escrow)`}
											</div>
										</div>
									</div>
								</CardHeader>

								<CardContent className="space-y-4 text-xs">
									{/* 3-Tab What-If Control */}
									<div className="rounded-xl border bg-muted/20 p-3">
										<div className="mb-3 inline-flex w-full rounded-lg border bg-muted/50 p-0.5 sm:w-auto">
											{(
												[
													["extra", "Extra Monthly"],
													["lump", "One-Time Lump Sum"],
													["target-date", "Target Payoff Date"],
												] as const
											).map(([k, label]) => (
												<button
													key={k}
													type="button"
													onClick={() => {
														setSingleTab(k);
														actions.updateSingleLoanSim({
															mode:
																k === "target-date"
																	? "target-date"
																	: "extra-payment",
														});
													}}
													className={cn(
														"flex-1 rounded-md px-3 py-1 font-medium sm:flex-initial",
														singleTab === k
															? "bg-background shadow-xs"
															: "text-muted-foreground",
													)}
												>
													{label}
												</button>
											))}
										</div>

										{singleTab === "extra" && (
											<div className="space-y-2">
												<div className="flex justify-between">
													<span>Extra Monthly Payment</span>
													<span className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
														+
														{fmtMoney(
															state.singleLoanSim.extraMonthlyMinor,
															state.currency,
															state.hideAmounts,
														)}
														/mo
													</span>
												</div>
												<input
													type="range"
													min={0}
													max={150000}
													step={2500}
													value={state.singleLoanSim.extraMonthlyMinor}
													onChange={(e) =>
														actions.updateSingleLoanSim({
															mode: "extra-payment",
															extraMonthlyMinor: Number(e.target.value),
														})
													}
													className="w-full accent-emerald-600"
												/>
											</div>
										)}

										{singleTab === "lump" && (
											<div className="space-y-2">
												<div className="flex justify-between">
													<span>One-Time Lump Sum Payment</span>
													<span className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
														{fmtMoney(
															state.singleLoanSim.lumpSumMinor,
															state.currency,
															state.hideAmounts,
														)}
													</span>
												</div>
												<input
													type="range"
													min={0}
													max={1000000}
													step={25000}
													value={state.singleLoanSim.lumpSumMinor}
													onChange={(e) =>
														actions.updateSingleLoanSim({
															lumpSumMinor: Number(e.target.value),
														})
													}
													className="w-full accent-emerald-600"
												/>
											</div>
										)}

										{singleTab === "target-date" && (
											<div className="space-y-2">
												<div className="flex justify-between">
													<span>Desired Payoff Date</span>
													<span className="font-semibold">
														{formatMonthOffset(
															state.singleLoanSim.targetMonths,
														)}{" "}
														({state.singleLoanSim.targetMonths} mo)
													</span>
												</div>
												<input
													type="range"
													min={6}
													max={Math.max(12, singleLoan.baseline.months)}
													step={1}
													value={Math.min(
														state.singleLoanSim.targetMonths,
														Math.max(12, singleLoan.baseline.months),
													)}
													onChange={(e) =>
														actions.updateSingleLoanSim({
															mode: "target-date",
															targetMonths: Number(e.target.value),
														})
													}
													className="w-full accent-primary"
												/>
												<div className="rounded bg-emerald-500/10 px-2.5 py-1.5 text-emerald-800 dark:text-emerald-300">
													Required extra payment:{" "}
													<strong className="tabular-nums">
														+
														{fmtMoney(
															singleLoan.effectiveExtraMonthlyMinor,
															state.currency,
															state.hideAmounts,
														)}
														/mo
													</strong>{" "}
													(Total{" "}
													{fmtMoney(
														singleLoan.debt.minPaymentMinor +
															singleLoan.effectiveExtraMonthlyMinor,
														state.currency,
														state.hideAmounts,
													)}
													/mo)
												</div>
											</div>
										)}
									</div>

									{/* Outcome KPIs */}
									<div className="grid grid-cols-3 gap-2.5 text-center">
										<div className="rounded-lg border p-2.5">
											<div className="text-[10px] text-muted-foreground">
												Payoff Date
											</div>
											<div className="font-semibold">
												{singleLoan.simulated.payoffLabel}
											</div>
										</div>
										<div className="rounded-lg border p-2.5">
											<div className="text-[10px] text-muted-foreground">
												Time Saved
											</div>
											<div className="font-semibold text-emerald-600 dark:text-emerald-400">
												{formatDurationMonths(singleLoan.monthsSaved)}
											</div>
										</div>
										<div className="rounded-lg border p-2.5">
											<div className="text-[10px] text-muted-foreground">
												Interest Saved
											</div>
											<div className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
												{fmtMoney(
													singleLoan.interestSavedMinor,
													state.currency,
													state.hideAmounts,
												)}
											</div>
										</div>
									</div>

									<SingleLoanAmortizationChart
										sim={singleLoan}
										currency={state.currency}
										hideAmounts={state.hideAmounts}
									/>

									{/* Sync-Aware Interest & Mode Integration Footer */}
									<div className="grid grid-cols-1 gap-2 rounded-lg border bg-muted/30 p-3 sm:grid-cols-2">
										<div>
											<div className="font-medium">
												Sync-Aware Interest Posting
											</div>
											<p className="mt-0.5 text-[11px] text-muted-foreground">
												{singleLoan.debt.syncMode === "balance-only"
													? "Balance Only synced loan: auto-interest defaults OFF so estimates never fight the bank balance."
													: `Editable monthly interest preview: ${fmtMoney(singleLoan.monthlyInterestPreviewMinor, state.currency, state.hideAmounts)}/mo.`}
											</p>
										</div>
										<div>
											<div className="font-medium">
												{state.budgetMode === "zero-based"
													? "Zero-Based Mode Bridge"
													: "Forecast Mode Bridge"}
											</div>
											<p className="mt-0.5 text-[11px] text-muted-foreground">
												{state.budgetMode === "zero-based"
													? `Paired 1:1 with expense Category "${singleLoan.debt.pairedZeroBasedCategory}" + Monthly Debt Payment Target.`
													: `Currently tracked via ${singleLoan.debt.trackingMode === "pay-down-goal" ? "Pay Down Goal (non-expense transfer)" : singleLoan.debt.trackingMode === "expense-category" ? `Expense Category (${singleLoan.debt.expenseCategoryName})` : "Unplanned"}.`}
											</p>
										</div>
									</div>
								</CardContent>
							</Card>
						</div>
					)}

					{/* 4. MULTI-DEBT STRATEGY ARENA */}
					{effectiveSelection.kind === "strategy-arena" && (
						<div className="space-y-4">
							<Card>
								<CardHeader className="pb-3">
									<div className="flex flex-wrap items-center justify-between gap-2">
										<div>
											<CardTitle className="text-lg">
												Multi-Debt Strategy Arena (Avalanche vs. Snowball)
											</CardTitle>
											<p className="text-xs text-muted-foreground">
												Compare interest saved vs. fast psychological wins, then
												scrub any future month to inspect every loan&apos;s
												remaining balance.
											</p>
										</div>
										<Button
											size="sm"
											variant="outline"
											onClick={actions.toggleIncludeMortgagePreset}
											className="h-7 text-xs"
										>
											{state.multiDebtSim.includedDebtIds.includes(
												"debt-mortgage",
											)
												? "Exclude Mortgage"
												: "+ Include Mortgage"}
										</Button>
									</div>
								</CardHeader>

								<CardContent className="space-y-4 text-xs">
									{/* Extra Budget Slider + Debt Chips */}
									<div className="space-y-3 rounded-xl border bg-muted/20 p-3">
										<div className="flex flex-wrap items-center justify-between gap-2">
											<span className="font-medium">
												Extra Monthly Budget (Rolled over as debts clear)
											</span>
											<span className="text-base font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
												+
												{fmtMoney(
													state.multiDebtSim.extraMonthlyBudgetMinor,
													state.currency,
													state.hideAmounts,
												)}
												/mo
											</span>
										</div>
										<input
											type="range"
											aria-label="Strategy Arena extra monthly budget"
											min={0}
											max={200000}
											step={2500}
											value={state.multiDebtSim.extraMonthlyBudgetMinor}
											onChange={(e) =>
												actions.updateMultiDebtSim({
													extraMonthlyBudgetMinor: Number(e.target.value),
												})
											}
											className="w-full accent-emerald-600"
										/>
										<div className="flex flex-wrap gap-1.5">
											{state.debts.map((d) => {
												const included =
													state.multiDebtSim.includedDebtIds.includes(d.id);
												return (
													<button
														key={d.id}
														type="button"
														onClick={() => actions.toggleDebtInMultiSim(d.id)}
														className={cn(
															"rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors",
															included
																? "border-primary bg-primary text-primary-foreground"
																: "text-muted-foreground opacity-60 hover:opacity-100",
														)}
													>
														{d.name} ({formatApr(d.aprBps)})
													</button>
												);
											})}
										</div>
									</div>

									<PayoffComparisonChart
										multiDebt={multiDebt}
										highlightedStrategy={state.multiDebtSim.highlightedStrategy}
										currency={state.currency}
										hideAmounts={state.hideAmounts}
									/>

									<Separator />

									{/* Interactive Future Month Scrubber Snapshot */}
									<div className="space-y-3">
										<div className="flex flex-wrap items-center justify-between gap-2">
											<div>
												<div className="font-semibold">
													Time Machine Scrubber: Month {clampedArenaMonth} (
													{formatMonthOffset(clampedArenaMonth)})
												</div>
												<div className="text-[11px] text-muted-foreground">
													Drag to see which debts are already eliminated under
													Avalanche vs. Snowball
												</div>
											</div>
											<Badge variant="outline" className="tabular-nums">
												Month {clampedArenaMonth} / {maxArenaMonths}
											</Badge>
										</div>

										<input
											type="range"
											aria-label="Scrub future payoff month"
											min={0}
											max={maxArenaMonths}
											step={1}
											value={clampedArenaMonth}
											onChange={(e) => setArenaMonth(Number(e.target.value))}
											className="w-full accent-primary"
										/>

										<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
											{/* Avalanche Snapshot */}
											<div className="space-y-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
												<div className="flex items-center justify-between">
													<span className="inline-flex items-center gap-1 font-semibold text-emerald-800 dark:text-emerald-300">
														<Flame className="size-3.5" /> Avalanche
													</span>
													<span className="font-semibold tabular-nums">
														{fmtMoney(
															avSnapshot?.totalRemainingMinor ?? 0,
															state.currency,
															state.hideAmounts,
														)}{" "}
														left
													</span>
												</div>
												<div className="space-y-1.5">
													{multiDebt.selectedDebts.map((d) => {
														const rem =
															avSnapshot?.perDebtRemainingMinor[d.id] ?? 0;
														const paidOff = rem === 0;
														return (
															<div
																key={d.id}
																className="flex items-center justify-between text-[11px]"
															>
																<span
																	className={cn(
																		paidOff &&
																			"line-through text-muted-foreground",
																	)}
																>
																	{d.name}
																</span>
																<span
																	className={cn(
																		"font-medium tabular-nums",
																		paidOff &&
																			"text-emerald-700 dark:text-emerald-400",
																	)}
																>
																	{paidOff
																		? "PAID OFF ✓"
																		: fmtCompactMoney(
																				rem,
																				state.currency,
																				state.hideAmounts,
																			)}
																</span>
															</div>
														);
													})}
												</div>
											</div>

											{/* Snowball Snapshot */}
											<div className="space-y-2 rounded-xl border border-sky-500/30 bg-sky-500/5 p-3">
												<div className="flex items-center justify-between">
													<span className="inline-flex items-center gap-1 font-semibold text-sky-800 dark:text-sky-300">
														<Snowflake className="size-3.5" /> Snowball
													</span>
													<span className="font-semibold tabular-nums">
														{fmtMoney(
															sbSnapshot?.totalRemainingMinor ?? 0,
															state.currency,
															state.hideAmounts,
														)}{" "}
														left
													</span>
												</div>
												<div className="space-y-1.5">
													{multiDebt.selectedDebts.map((d) => {
														const rem =
															sbSnapshot?.perDebtRemainingMinor[d.id] ?? 0;
														const paidOff = rem === 0;
														return (
															<div
																key={d.id}
																className="flex items-center justify-between text-[11px]"
															>
																<span
																	className={cn(
																		paidOff &&
																			"line-through text-muted-foreground",
																	)}
																>
																	{d.name}
																</span>
																<span
																	className={cn(
																		"font-medium tabular-nums",
																		paidOff && "text-sky-700 dark:text-sky-400",
																	)}
																>
																	{paidOff
																		? "PAID OFF ✓"
																		: fmtCompactMoney(
																				rem,
																				state.currency,
																				state.hideAmounts,
																			)}
																</span>
															</div>
														);
													})}
												</div>
											</div>
										</div>
									</div>
								</CardContent>
							</Card>
						</div>
					)}
				</section>
			</div>
		</div>
	);
}

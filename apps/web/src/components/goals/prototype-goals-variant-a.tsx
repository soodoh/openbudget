/**
 * THROWAWAY PROTOTYPE VARIANT A — do not merge to main.
 * Structure: Segmented Goals / Loan Planner workspace; Goal Cards + sticky
 * Account Allocation Health Rail + wide Slide-Over Goal Drawer; Split-Screen Loan Lab.
 */
import {
	AlertTriangle,
	ArrowRight,
	Flame,
	Link2,
	ShieldAlert,
	SlidersHorizontal,
	Snowflake,
	Target,
	TrendingDown,
	Unlink,
} from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from "@/components/ui/sheet";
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

export function GoalsVariantA({
	state,
	goalsView,
	singleLoan,
	multiDebt,
	actions,
}: VariantProps) {
	const [workspaceTab, setWorkspaceTab] = useState<"goals" | "loans">("goals");
	const [loanSubTab, setLoanSubTab] = useState<"multi" | "single">("multi");
	const [activeGoalId, setActiveGoalId] = useState<string | null>(null);
	const [drawerTab, setDrawerTab] = useState<"allocations" | "spend" | "plan">(
		"allocations",
	);
	const [highlightedAccountId, setHighlightedAccountId] = useState<
		string | null
	>(null);
	const [showAmortRows, setShowAmortRows] = useState(false);

	const readOnly = state.role === "viewer";
	const activeSaveUp = goalsView.saveUpGoals.find(
		(g) => g.goal.id === activeGoalId,
	);

	const effectiveTab =
		state.budgetMode === "zero-based" && workspaceTab === "goals"
			? "goals"
			: workspaceTab;

	return (
		<div className="space-y-5">
			{/* Top segmented surface header */}
			<div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
				<div>
					<h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
						{effectiveTab === "goals"
							? "Forecast Goals & Allocations"
							: "Shared Loan Planner"}
					</h1>
					<p className="text-xs text-muted-foreground sm:text-sm">
						{effectiveTab === "goals"
							? "Variant A: Goal Cards paired with a sticky Account Allocation Health Rail and slide-over Goal Drawer."
							: "Variant A: Split-Screen Loan Lab comparing multi-debt Avalanche vs. Snowball and single-loan payoff sliders."}
					</p>
				</div>

				<div
					role="tablist"
					aria-label="Workspace surface"
					className="inline-flex w-full rounded-xl border bg-muted/50 p-1 sm:w-auto"
				>
					<button
						type="button"
						role="tab"
						aria-selected={effectiveTab === "goals"}
						onClick={() => setWorkspaceTab("goals")}
						className={cn(
							"flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors sm:flex-initial sm:text-sm",
							effectiveTab === "goals"
								? "bg-background text-foreground shadow-xs"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						<Target className="size-4" />
						Goals
						{state.budgetMode === "forecast" &&
							goalsView.overAllocatedAccounts.length > 0 && (
								<span className="inline-flex size-2 rounded-full bg-red-500" />
							)}
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={effectiveTab === "loans"}
						onClick={() => setWorkspaceTab("loans")}
						className={cn(
							"flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors sm:flex-initial sm:text-sm",
							effectiveTab === "loans"
								? "bg-background text-foreground shadow-xs"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						<TrendingDown className="size-4" />
						Loan Planner
					</button>
				</div>
			</div>

			{/* GOALS SURFACE */}
			{effectiveTab === "goals" &&
				(state.budgetMode === "zero-based" ? (
					<ZeroBasedGoalsNotice
						onSwitchToForecast={() => actions.setBudgetMode("forecast")}
						onOpenLoanPlanner={() => setWorkspaceTab("loans")}
					/>
				) : (
					<div className="space-y-4">
						<DoubleCountGuardBanner
							conflicts={goalsView.doubleCountConflicts}
							currency={state.currency}
							hideAmounts={state.hideAmounts}
							readOnly={readOnly}
							onResolveToGoal={actions.resolveDoubleCountToGoal}
							onResolveToExpense={actions.resolveDoubleCountToExpense}
						/>

						<div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
							{/* Left 8 cols: Save Up + Pay Down Cards */}
							<div className="space-y-6 lg:col-span-8">
								{/* Save Up Section */}
								<section className="space-y-3">
									<div className="flex flex-wrap items-center justify-between gap-2">
										<div className="flex items-center gap-2">
											<h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
												Save Up Goals ({goalsView.saveUpGoals.length})
											</h2>
											{highlightedAccountId && (
												<Button
													size="sm"
													variant="ghost"
													onClick={() => setHighlightedAccountId(null)}
													className="h-6 px-2 text-xs"
												>
													Clear account filter ×
												</Button>
											)}
										</div>
										<span className="text-xs text-muted-foreground">
											Click any card to edit Fund Allocations or link Spend from
											Goal
										</span>
									</div>

									<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
										{goalsView.saveUpGoals.map((item) => {
											const accent = GOAL_ACCENT[item.goal.accentColor];
											const matchesHighlight =
												!highlightedAccountId ||
												item.goal.allocations.some(
													(a) => a.accountId === highlightedAccountId,
												);
											return (
												<Card
													key={item.goal.id}
													className={cn(
														"group cursor-pointer transition-all hover:border-foreground/30 hover:shadow-sm",
														item.hasOverAllocatedAccount && "border-red-500/40",
														!matchesHighlight && "opacity-45",
													)}
													onClick={() => {
														setActiveGoalId(item.goal.id);
														setDrawerTab("allocations");
													}}
												>
													<CardHeader className="pb-2">
														<div className="flex items-start justify-between gap-2">
															<div className="flex items-center gap-2.5">
																<div
																	className={cn(
																		"flex size-9 items-center justify-center rounded-lg",
																		accent.softBg,
																		accent.text,
																	)}
																>
																	<GoalIcon
																		icon={item.goal.icon}
																		className="size-4"
																	/>
																</div>
																<div>
																	<CardTitle className="text-sm font-semibold">
																		{item.goal.name}
																	</CardTitle>
																	<div className="text-[11px] text-muted-foreground">
																		Target{" "}
																		{formatMonthOffset(
																			item.goal.targetMonthOffset,
																		)}
																		{item.goal.annualGrowthRateBps > 0 &&
																			` · ${(item.goal.annualGrowthRateBps / 100).toFixed(1)}% growth`}
																	</div>
																</div>
															</div>
															<GoalStatusBadge status={item.status} />
														</div>
													</CardHeader>

													<CardContent className="space-y-3">
														{/* Progress bar */}
														<div>
															<div className="flex items-baseline justify-between text-xs">
																<span className="text-base font-semibold tabular-nums">
																	{fmtMoney(
																		item.netFundedMinor,
																		state.currency,
																		state.hideAmounts,
																	)}
																</span>
																<span className="tabular-nums text-muted-foreground">
																	of{" "}
																	{fmtMoney(
																		item.goal.targetMinor,
																		state.currency,
																		state.hideAmounts,
																	)}{" "}
																	({item.progressPct}%)
																</span>
															</div>
															<div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-muted">
																<div
																	style={{ width: `${item.progressPct}%` }}
																	className={cn(
																		"h-full rounded-full transition-all",
																		accent.bar,
																	)}
																/>
															</div>
														</div>

														{/* Linked account pills */}
														<div className="flex flex-wrap gap-1.5">
															{item.goal.allocations.map((alloc) => {
																const acct = state.fundingAccounts.find(
																	(a) => a.id === alloc.accountId,
																);
																if (!acct) return null;
																const over =
																	goalsView.overAllocatedAccounts.some(
																		(o) => o.account.id === acct.id,
																	);
																return (
																	<span
																		key={alloc.accountId}
																		className={cn(
																			"inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px]",
																			over
																				? "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300"
																				: "bg-muted/50 text-muted-foreground",
																		)}
																	>
																		{over && (
																			<AlertTriangle className="size-2.5" />
																		)}
																		{acct.name}:{" "}
																		<strong className="tabular-nums text-foreground">
																			{fmtCompactMoney(
																				alloc.fullBalance
																					? acct.balanceMinor
																					: alloc.amountMinor,
																				state.currency,
																				state.hideAmounts,
																			)}
																		</strong>
																		{alloc.fullBalance && (
																			<span className="text-[10px]">
																				(Full)
																			</span>
																		)}
																	</span>
																);
															})}
														</div>

														{/* Spend from Goal callout + Planned footer */}
														<div className="flex items-center justify-between border-t pt-2.5 text-xs">
															<div>
																<span className="text-muted-foreground">
																	Planned:{" "}
																</span>
																<span className="font-semibold tabular-nums">
																	{fmtMoney(
																		item.goal.monthlyPlannedMinor,
																		state.currency,
																		state.hideAmounts,
																	)}
																	/mo
																</span>
																{item.status === "at-risk" && (
																	<div className="text-[11px] text-amber-700 dark:text-amber-300">
																		Need{" "}
																		{fmtMoney(
																			item.requiredMonthlyToHitTargetMinor,
																			state.currency,
																			state.hideAmounts,
																		)}
																		/mo to hit target
																	</div>
																)}
															</div>
															{item.spendFromGoalMinor > 0 ? (
																<Badge
																	variant="outline"
																	className="border-sky-500/40 bg-sky-500/10 text-[10px] text-sky-700 dark:text-sky-300"
																>
																	-
																	{fmtCompactMoney(
																		item.spendFromGoalMinor,
																		state.currency,
																		state.hideAmounts,
																	)}{" "}
																	spent from goal
																</Badge>
															) : (
																<span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-muted-foreground group-hover:text-foreground">
																	Manage <ArrowRight className="size-3" />
																</span>
															)}
														</div>
													</CardContent>
												</Card>
											);
										})}
									</div>
								</section>

								{/* Pay Down Section */}
								<section className="space-y-3">
									<div className="flex flex-wrap items-center justify-between gap-2">
										<h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
											Pay Down Goals ({goalsView.payDownGoals.length})
										</h2>
										<div className="flex flex-wrap items-center gap-2">
											{goalsView.doubleCountConflicts.length === 0 && (
												<Button
													size="sm"
													variant="outline"
													disabled={readOnly}
													onClick={actions.triggerMortgageDoubleCountDemo}
													className="h-7 gap-1 text-xs"
												>
													<ShieldAlert className="size-3.5 text-amber-600" />
													Test Double-Count Guard (Add Mortgage)
												</Button>
											)}
											<Button
												size="sm"
												variant="ghost"
												onClick={() => setWorkspaceTab("loans")}
												className="h-7 gap-1 text-xs"
											>
												Open Payoff Simulator
												<ArrowRight className="size-3" />
											</Button>
										</div>
									</div>

									<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
										{goalsView.payDownGoals.map((pd) => (
											<Card
												key={pd.goal.id}
												className={cn(
													pd.hasDoubleCountConflict && "border-amber-500/50",
												)}
											>
												<CardHeader className="pb-2">
													<div className="flex items-start justify-between gap-2">
														<div>
															<CardTitle className="text-sm font-semibold">
																{pd.goal.name}
															</CardTitle>
															<div className="text-[11px] text-muted-foreground">
																{pd.debts.map((d) => d.name).join(", ")} ·
																Payoff{" "}
																<strong>{pd.projectedPayoffLabel}</strong>
															</div>
														</div>
														<Badge variant="outline" className="text-[10px]">
															Non-expense transfer
														</Badge>
													</div>
												</CardHeader>
												<CardContent className="space-y-3 text-xs">
													<div className="flex items-baseline justify-between">
														<span className="text-muted-foreground">
															Remaining Debt
														</span>
														<span className="text-base font-semibold tabular-nums text-rose-600 dark:text-rose-400">
															{fmtMoney(
																pd.totalBalanceMinor,
																state.currency,
																state.hideAmounts,
															)}
														</span>
													</div>

													<div className="space-y-1.5">
														<div className="flex items-center justify-between">
															<span className="text-muted-foreground">
																Monthly Planned (min{" "}
																{fmtMoney(
																	pd.totalMinPaymentMinor,
																	state.currency,
																	state.hideAmounts,
																)}
																)
															</span>
															<span
																className={cn(
																	"font-semibold tabular-nums",
																	pd.isBelowMinimum &&
																		"text-red-600 dark:text-red-400",
																)}
															>
																{fmtMoney(
																	pd.goal.monthlyPlannedMinor,
																	state.currency,
																	state.hideAmounts,
																)}
																/mo
															</span>
														</div>
														<input
															type="range"
															aria-label={`${pd.goal.name} monthly planned payment`}
															min={pd.totalMinPaymentMinor}
															max={pd.totalMinPaymentMinor + 100000}
															step={2500}
															disabled={readOnly}
															value={Math.max(
																pd.totalMinPaymentMinor,
																pd.goal.monthlyPlannedMinor,
															)}
															onChange={(e) =>
																actions.setPayDownPlanned(
																	pd.goal.id,
																	Number(e.target.value),
																)
															}
															className="w-full accent-primary"
														/>
													</div>

													<div className="flex items-center justify-between border-t pt-2 text-[11px] text-muted-foreground">
														<span>
															Est. interest:{" "}
															<strong className="tabular-nums text-foreground">
																{fmtMoney(
																	pd.projectedTotalInterestMinor,
																	state.currency,
																	state.hideAmounts,
																)}
															</strong>
														</span>
														<button
															type="button"
															onClick={() => {
																if (pd.debts[0]) {
																	actions.updateSingleLoanSim({
																		debtId: pd.debts[0].id,
																	});
																}
																setLoanSubTab("single");
																setWorkspaceTab("loans");
															}}
															className="font-medium text-primary hover:underline"
														>
															Simulate extra →
														</button>
													</div>
												</CardContent>
											</Card>
										))}
									</div>
								</section>

								{/* Recent Transactions for quick Spend from Goal */}
								<section className="space-y-2.5">
									<div className="flex items-center justify-between">
										<h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
											Spend from Goal & Contributions
										</h2>
										<span className="text-xs text-muted-foreground">
											May Actual Spending:{" "}
											<strong className="tabular-nums text-foreground">
												{fmtMoney(
													goalsView.adjustedMonthlyActualSpendingMinor,
													state.currency,
													state.hideAmounts,
												)}
											</strong>{" "}
											(
											{fmtMoney(
												goalsView.totalSpendFromGoalExcludedMinor,
												state.currency,
												state.hideAmounts,
											)}{" "}
											excluded)
										</span>
									</div>

									<Card>
										<CardContent className="divide-y p-0">
											{state.transactions.map((tx) => {
												const isOutflow = tx.amountMinor < 0;
												const linkedGoal = state.saveUpGoals.find(
													(g) => g.id === tx.linkedGoalId,
												);
												return (
													<div
														key={tx.id}
														className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
													>
														<div className="min-w-0">
															<div className="flex flex-wrap items-center gap-1.5">
																<span className="text-sm font-medium">
																	{tx.payee}
																</span>
																{tx.isCreditCard && (
																	<Badge
																		variant="outline"
																		className="text-[10px]"
																	>
																		Credit Card
																	</Badge>
																)}
																{tx.linkType === "spend-from-goal" &&
																	linkedGoal && (
																		<Badge className="border-sky-500/40 bg-sky-500/15 text-[10px] text-sky-700 dark:text-sky-300">
																			Spend from {linkedGoal.name}
																		</Badge>
																	)}
																{tx.linkType === "contribution" &&
																	linkedGoal && (
																		<Badge className="border-emerald-500/40 bg-emerald-500/15 text-[10px] text-emerald-700 dark:text-emerald-300">
																			Contribution → {linkedGoal.name}
																		</Badge>
																	)}
															</div>
															<div className="text-[11px] text-muted-foreground">
																{tx.date} · {tx.accountName} · {tx.categoryName}
																{tx.isCreditCard &&
																	tx.linkType === "spend-from-goal" && (
																		<span className="ml-1.5 font-medium text-sky-700 dark:text-sky-300">
																			· Tip: Reimburse card from savings
																		</span>
																	)}
															</div>
														</div>

														<div className="flex items-center justify-between gap-2 sm:justify-end">
															<span
																className={cn(
																	"text-sm font-semibold tabular-nums",
																	isOutflow
																		? "text-foreground"
																		: "text-emerald-600 dark:text-emerald-400",
																)}
															>
																{fmtMoney(
																	tx.amountMinor,
																	state.currency,
																	state.hideAmounts,
																)}
															</span>

															{tx.linkedGoalId ? (
																<Button
																	size="sm"
																	variant="ghost"
																	disabled={readOnly}
																	onClick={() =>
																		actions.linkTransaction(tx.id, null, "none")
																	}
																	className="h-7 gap-1 px-2 text-xs text-muted-foreground"
																>
																	<Unlink className="size-3" />
																	Unlink
																</Button>
															) : (
																<Button
																	size="sm"
																	variant="outline"
																	disabled={readOnly}
																	onClick={() =>
																		actions.linkTransaction(
																			tx.id,
																			tx.payee.includes("Home Depot")
																				? "goal-remodel"
																				: "goal-japan",
																			isOutflow
																				? "spend-from-goal"
																				: "contribution",
																		)
																	}
																	className="h-7 gap-1 px-2 text-xs"
																>
																	<Link2 className="size-3" />
																	{isOutflow
																		? "Spend from Goal"
																		: "Link Contribution"}
																</Button>
															)}
														</div>
													</div>
												);
											})}
										</CardContent>
									</Card>
								</section>
							</div>

							{/* Right 4 cols: Sticky Account Allocation Health Rail + Left to Budget */}
							<aside className="space-y-4 lg:col-span-4">
								<div className="space-y-4 lg:sticky lg:top-20">
									<Card>
										<CardHeader className="pb-2">
											<CardTitle className="flex items-center justify-between text-sm">
												<span>Account Allocation Health</span>
												<span className="text-[11px] font-normal text-muted-foreground">
													Click to filter
												</span>
											</CardTitle>
										</CardHeader>
										<CardContent className="space-y-2.5">
											{goalsView.accountAllocations.map((aa) => (
												<div
													key={aa.account.id}
													className={cn(
														"space-y-1 rounded-lg transition-all",
														highlightedAccountId === aa.account.id &&
															"ring-2 ring-primary",
													)}
												>
													<AccountAllocationMeter
														item={aa}
														currency={state.currency}
														hideAmounts={state.hideAmounts}
														readOnly={readOnly}
														onTrim={() =>
															actions.trimOverAllocation(aa.account.id)
														}
														compact
													/>
													<button
														type="button"
														onClick={() =>
															setHighlightedAccountId((prev) =>
																prev === aa.account.id ? null : aa.account.id,
															)
														}
														className="w-full text-right text-[10px] font-medium text-muted-foreground hover:text-foreground"
													>
														{highlightedAccountId === aa.account.id
															? "Showing goals funded by this account (clear)"
															: "Filter goals by this account"}
													</button>
												</div>
											))}
										</CardContent>
									</Card>

									<Card>
										<CardHeader className="pb-2">
											<CardTitle className="text-sm">
												Monthly Left to Budget Impact
											</CardTitle>
										</CardHeader>
										<CardContent className="space-y-2 text-xs">
											<div className="flex justify-between">
												<span className="text-muted-foreground">
													Expected Income
												</span>
												<span className="font-medium tabular-nums">
													{fmtMoney(
														state.expectedIncomeMinor,
														state.currency,
														state.hideAmounts,
													)}
												</span>
											</div>
											<div className="flex justify-between">
												<span className="text-muted-foreground">
													Planned Expenses (incl. Expense-tracked debt)
												</span>
												<span className="font-medium tabular-nums">
													−
													{fmtMoney(
														goalsView.totalPlannedExpensesMinor,
														state.currency,
														state.hideAmounts,
													)}
												</span>
											</div>
											<div className="flex justify-between">
												<span className="text-muted-foreground">
													Planned Goals (Save Up + Pay Down)
												</span>
												<span className="font-medium tabular-nums">
													−
													{fmtMoney(
														goalsView.totalPlannedGoalsMinor,
														state.currency,
														state.hideAmounts,
													)}
												</span>
											</div>
											<Separator />
											<div className="flex justify-between text-sm font-semibold">
												<span>Left to Budget</span>
												<span
													className={cn(
														"tabular-nums",
														goalsView.leftToBudgetMinor < 0
															? "text-red-600 dark:text-red-400"
															: "text-emerald-600 dark:text-emerald-400",
													)}
												>
													{fmtMoney(
														goalsView.leftToBudgetMinor,
														state.currency,
														state.hideAmounts,
													)}
												</span>
											</div>
										</CardContent>
									</Card>
								</div>
							</aside>
						</div>
					</div>
				))}

			{/* LOAN PLANNER SURFACE (Split Loan Lab) */}
			{effectiveTab === "loans" && (
				<div className="space-y-4">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="inline-flex rounded-lg border bg-muted/50 p-0.5 text-xs">
							<button
								type="button"
								onClick={() => setLoanSubTab("multi")}
								className={cn(
									"rounded-md px-3 py-1.5 font-medium transition-colors",
									loanSubTab === "multi"
										? "bg-background text-foreground shadow-xs"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								Multi-Debt: Avalanche vs. Snowball
							</button>
							<button
								type="button"
								onClick={() => setLoanSubTab("single")}
								className={cn(
									"rounded-md px-3 py-1.5 font-medium transition-colors",
									loanSubTab === "single"
										? "bg-background text-foreground shadow-xs"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								Single-Loan Simulator & Amortization
							</button>
						</div>

						{state.role === "viewer" && (
							<Badge
								variant="outline"
								className="text-xs text-amber-700 dark:text-amber-300"
							>
								Viewer read-only · Local what-if sliders active
							</Badge>
						)}
					</div>

					{loanSubTab === "multi" ? (
						<div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
							{/* Left 4 cols: Controls */}
							<div className="space-y-4 lg:col-span-4">
								<Card>
									<CardHeader className="pb-2">
										<CardTitle className="flex items-center gap-1.5 text-sm">
											<SlidersHorizontal className="size-4" />
											Extra Monthly Debt Budget
										</CardTitle>
									</CardHeader>
									<CardContent className="space-y-4 text-xs">
										<div className="space-y-2">
											<div className="flex items-baseline justify-between">
												<span className="text-muted-foreground">
													Extra above minimums
												</span>
												<span className="text-lg font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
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
												aria-label="Extra monthly budget for multi-debt payoff"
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
												{[0, 20000, 40000, 75000, 120000].map((val) => (
													<button
														key={val}
														type="button"
														onClick={() =>
															actions.updateMultiDebtSim({
																extraMonthlyBudgetMinor: val,
															})
														}
														className={cn(
															"rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors",
															state.multiDebtSim.extraMonthlyBudgetMinor === val
																? "border-primary bg-primary text-primary-foreground"
																: "hover:bg-muted",
														)}
													>
														+${val / 100}
													</button>
												))}
											</div>
										</div>

										<Separator />

										<div className="space-y-1.5">
											<div className="flex justify-between">
												<span className="text-muted-foreground">
													One-time lump sum (Month 1)
												</span>
												<span className="font-semibold tabular-nums">
													{fmtMoney(
														state.multiDebtSim.lumpSumMinor,
														state.currency,
														state.hideAmounts,
													)}
												</span>
											</div>
											<input
												type="range"
												aria-label="One-time lump sum payment"
												min={0}
												max={1000000}
												step={50000}
												value={state.multiDebtSim.lumpSumMinor}
												onChange={(e) =>
													actions.updateMultiDebtSim({
														lumpSumMinor: Number(e.target.value),
													})
												}
												className="w-full accent-primary"
											/>
										</div>

										<Separator />

										<div className="space-y-2">
											<div className="flex items-center justify-between">
												<span className="font-medium">Included Debts</span>
												<Button
													size="sm"
													variant="outline"
													onClick={actions.toggleIncludeMortgagePreset}
													className="h-6 px-2 text-[11px]"
												>
													{state.multiDebtSim.includedDebtIds.includes(
														"debt-mortgage",
													)
														? "Exclude Mortgage"
														: "+ Include Mortgage"}
												</Button>
											</div>
											<div className="space-y-1.5">
												{state.debts.map((debt) => {
													const checked =
														state.multiDebtSim.includedDebtIds.includes(
															debt.id,
														);
													return (
														<label
															key={debt.id}
															className={cn(
																"flex cursor-pointer items-center justify-between rounded-lg border px-2.5 py-2 transition-colors",
																checked
																	? "border-foreground/20 bg-card"
																	: "opacity-55",
															)}
														>
															<div className="flex items-center gap-2">
																<input
																	type="checkbox"
																	checked={checked}
																	onChange={() =>
																		actions.toggleDebtInMultiSim(debt.id)
																	}
																	className="size-3.5 rounded accent-primary"
																/>
																<div>
																	<div className="font-medium leading-tight">
																		{debt.name}
																	</div>
																	<div className="text-[10px] text-muted-foreground">
																		{debt.kind} · {formatApr(debt.aprBps)} APR
																	</div>
																</div>
															</div>
															<span className="font-semibold tabular-nums">
																{fmtCompactMoney(
																	debt.balanceMinor,
																	state.currency,
																	state.hideAmounts,
																)}
															</span>
														</label>
													);
												})}
											</div>
										</div>
									</CardContent>
								</Card>
							</div>

							{/* Right 8 cols: Visualization & Head-to-Head Comparison */}
							<div className="space-y-4 lg:col-span-8">
								{/* Strategy Winner Cards */}
								<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
									<button
										type="button"
										onClick={() =>
											actions.updateMultiDebtSim({
												highlightedStrategy: "avalanche",
											})
										}
										className={cn(
											"rounded-xl border p-4 text-left transition-all",
											state.multiDebtSim.highlightedStrategy === "avalanche"
												? "border-emerald-500 bg-emerald-500/5 ring-1 ring-emerald-500/40"
												: "bg-card hover:border-foreground/30",
										)}
									>
										<div className="flex items-center justify-between">
											<span className="inline-flex items-center gap-1.5 text-sm font-semibold">
												<Flame className="size-4 text-emerald-600" />
												Debt Avalanche
											</span>
											<Badge className="bg-emerald-500/15 text-[10px] text-emerald-700 dark:text-emerald-300">
												Lowest Interest
											</Badge>
										</div>
										<p className="mt-0.5 text-[11px] text-muted-foreground">
											Highest APR first (
											{multiDebt.avalanche.milestones[0]?.debtName ?? "—"})
										</p>
										<div className="mt-3 grid grid-cols-2 gap-2 text-xs">
											<div>
												<div className="text-muted-foreground">Debt-Free</div>
												<div className="text-base font-semibold">
													{multiDebt.avalanche.debtFreeLabel}
												</div>
												<div className="text-[11px] text-emerald-700 dark:text-emerald-400">
													{multiDebt.avalancheMonthsSavedVsMinimums} mo faster
												</div>
											</div>
											<div>
												<div className="text-muted-foreground">
													Total Interest
												</div>
												<div className="text-base font-semibold tabular-nums">
													{fmtMoney(
														multiDebt.avalanche.totalInterestMinor,
														state.currency,
														state.hideAmounts,
													)}
												</div>
												<div className="text-[11px] text-emerald-700 dark:text-emerald-400">
													Saves{" "}
													{fmtMoney(
														multiDebt.avalancheInterestSavingsVsMinimumsMinor,
														state.currency,
														state.hideAmounts,
													)}
												</div>
											</div>
										</div>
									</button>

									<button
										type="button"
										onClick={() =>
											actions.updateMultiDebtSim({
												highlightedStrategy: "snowball",
											})
										}
										className={cn(
											"rounded-xl border p-4 text-left transition-all",
											state.multiDebtSim.highlightedStrategy === "snowball"
												? "border-sky-500 bg-sky-500/5 ring-1 ring-sky-500/40"
												: "bg-card hover:border-foreground/30",
										)}
									>
										<div className="flex items-center justify-between">
											<span className="inline-flex items-center gap-1.5 text-sm font-semibold">
												<Snowflake className="size-4 text-sky-600" />
												Debt Snowball
											</span>
											<Badge className="bg-sky-500/15 text-[10px] text-sky-700 dark:text-sky-300">
												{multiDebt.firstWinDeltaMonths > 0
													? `1st win ${multiDebt.firstWinDeltaMonths} mo sooner`
													: "Smallest Balance First"}
											</Badge>
										</div>
										<p className="mt-0.5 text-[11px] text-muted-foreground">
											Smallest balance first (
											{multiDebt.snowball.milestones[0]?.debtName ?? "—"})
										</p>
										<div className="mt-3 grid grid-cols-2 gap-2 text-xs">
											<div>
												<div className="text-muted-foreground">Debt-Free</div>
												<div className="text-base font-semibold">
													{multiDebt.snowball.debtFreeLabel}
												</div>
												<div className="text-[11px] text-sky-700 dark:text-sky-400">
													{multiDebt.snowballMonthsSavedVsMinimums} mo faster
												</div>
											</div>
											<div>
												<div className="text-muted-foreground">
													Total Interest
												</div>
												<div className="text-base font-semibold tabular-nums">
													{fmtMoney(
														multiDebt.snowball.totalInterestMinor,
														state.currency,
														state.hideAmounts,
													)}
												</div>
												<div className="text-[11px] text-muted-foreground">
													{multiDebt.avalancheSavingsOverSnowballMinor > 0
														? `+${fmtMoney(multiDebt.avalancheSavingsOverSnowballMinor, state.currency, state.hideAmounts)} vs Avalanche`
														: "Tied with Avalanche"}
												</div>
											</div>
										</div>
									</button>
								</div>

								<Card>
									<CardContent className="p-4">
										<PayoffComparisonChart
											multiDebt={multiDebt}
											highlightedStrategy={
												state.multiDebtSim.highlightedStrategy
											}
											currency={state.currency}
											hideAmounts={state.hideAmounts}
										/>
									</CardContent>
								</Card>

								{/* Payoff Domino Sequence */}
								<Card>
									<CardHeader className="pb-2">
										<CardTitle className="text-sm">
											Payoff Order (
											{state.multiDebtSim.highlightedStrategy === "avalanche"
												? "Avalanche — Highest APR First"
												: "Snowball — Smallest Balance First"}
											)
										</CardTitle>
									</CardHeader>
									<CardContent className="grid grid-cols-1 gap-2 sm:grid-cols-2">
										{(state.multiDebtSim.highlightedStrategy === "avalanche"
											? multiDebt.avalanche.milestones
											: multiDebt.snowball.milestones
										).map((m) => (
											<div
												key={m.debtId}
												className="flex items-center justify-between rounded-lg border bg-muted/20 px-3 py-2 text-xs"
											>
												<div className="flex items-center gap-2.5">
													<span
														className="flex size-6 items-center justify-center rounded-full text-[11px] font-bold text-white"
														style={{ backgroundColor: m.color }}
													>
														{m.orderIndex}
													</span>
													<div>
														<div className="font-medium">{m.debtName}</div>
														<div className="text-[11px] text-muted-foreground">
															{formatApr(m.aprBps)} · Paid off{" "}
															<strong>{m.payoffLabel}</strong> (Mo{" "}
															{m.payoffMonth})
														</div>
													</div>
												</div>
												<div className="text-right tabular-nums">
													<div className="font-medium">
														{fmtCompactMoney(
															m.interestPaidMinor,
															state.currency,
															state.hideAmounts,
														)}
													</div>
													<div className="text-[10px] text-muted-foreground">
														interest
													</div>
												</div>
											</div>
										))}
									</CardContent>
								</Card>
							</div>
						</div>
					) : (
						/* Single-Loan Lab */
						<div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
							<div className="space-y-4 lg:col-span-4">
								<Card>
									<CardHeader className="pb-2">
										<CardTitle className="text-sm">
											Select Loan / Card
										</CardTitle>
									</CardHeader>
									<CardContent className="space-y-2">
										{state.debts.map((debt) => (
											<button
												key={debt.id}
												type="button"
												onClick={() =>
													actions.updateSingleLoanSim({ debtId: debt.id })
												}
												className={cn(
													"flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition-colors",
													state.singleLoanSim.debtId === debt.id
														? "border-primary bg-primary/5 font-medium"
														: "hover:bg-muted/50",
												)}
											>
												<div>
													<div>{debt.name}</div>
													<div className="text-[11px] text-muted-foreground">
														{formatApr(debt.aprBps)} · Min{" "}
														{fmtMoney(
															debt.minPaymentMinor,
															state.currency,
															state.hideAmounts,
														)}
													</div>
												</div>
												<span className="font-semibold tabular-nums">
													{fmtCompactMoney(
														debt.balanceMinor,
														state.currency,
														state.hideAmounts,
													)}
												</span>
											</button>
										))}
									</CardContent>
								</Card>

								<Card>
									<CardHeader className="pb-2">
										<CardTitle className="text-sm">What-If Controls</CardTitle>
									</CardHeader>
									<CardContent className="space-y-3 text-xs">
										<div className="grid grid-cols-2 gap-1 rounded-lg border bg-muted/40 p-0.5">
											<button
												type="button"
												onClick={() =>
													actions.updateSingleLoanSim({ mode: "extra-payment" })
												}
												className={cn(
													"rounded-md py-1 font-medium",
													state.singleLoanSim.mode === "extra-payment"
														? "bg-background shadow-xs"
														: "text-muted-foreground",
												)}
											>
												Extra Payment
											</button>
											<button
												type="button"
												onClick={() =>
													actions.updateSingleLoanSim({ mode: "target-date" })
												}
												className={cn(
													"rounded-md py-1 font-medium",
													state.singleLoanSim.mode === "target-date"
														? "bg-background shadow-xs"
														: "text-muted-foreground",
												)}
											>
												Target Date
											</button>
										</div>

										{state.singleLoanSim.mode === "extra-payment" ? (
											<div className="space-y-1.5">
												<div className="flex justify-between">
													<span className="text-muted-foreground">
														Extra Monthly Payment
													</span>
													<span className="font-semibold tabular-nums">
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
													aria-label="Extra monthly loan payment"
													min={0}
													max={150000}
													step={2500}
													value={state.singleLoanSim.extraMonthlyMinor}
													onChange={(e) =>
														actions.updateSingleLoanSim({
															extraMonthlyMinor: Number(e.target.value),
														})
													}
													className="w-full accent-primary"
												/>
											</div>
										) : (
											<div className="space-y-1.5">
												<div className="flex justify-between">
													<span className="text-muted-foreground">
														Target Payoff Date
													</span>
													<span className="font-semibold">
														{formatMonthOffset(
															state.singleLoanSim.targetMonths,
														)}{" "}
														({state.singleLoanSim.targetMonths} mo)
													</span>
												</div>
												<input
													type="range"
													aria-label="Target payoff months"
													min={6}
													max={Math.max(12, singleLoan.baseline.months)}
													step={1}
													value={Math.min(
														state.singleLoanSim.targetMonths,
														Math.max(12, singleLoan.baseline.months),
													)}
													onChange={(e) =>
														actions.updateSingleLoanSim({
															targetMonths: Number(e.target.value),
														})
													}
													className="w-full accent-primary"
												/>
												<div className="rounded-md bg-emerald-500/10 px-2.5 py-1.5 text-emerald-800 dark:text-emerald-300">
													Required extra:{" "}
													<strong className="tabular-nums">
														+
														{fmtMoney(
															singleLoan.effectiveExtraMonthlyMinor,
															state.currency,
															state.hideAmounts,
														)}
														/mo
													</strong>
												</div>
											</div>
										)}

										<div className="space-y-1.5">
											<div className="flex justify-between">
												<span className="text-muted-foreground">
													One-Time Lump Sum
												</span>
												<span className="font-semibold tabular-nums">
													{fmtMoney(
														state.singleLoanSim.lumpSumMinor,
														state.currency,
														state.hideAmounts,
													)}
												</span>
											</div>
											<input
												type="range"
												aria-label="Single loan lump sum"
												min={0}
												max={1000000}
												step={25000}
												value={state.singleLoanSim.lumpSumMinor}
												onChange={(e) =>
													actions.updateSingleLoanSim({
														lumpSumMinor: Number(e.target.value),
													})
												}
												className="w-full accent-primary"
											/>
										</div>

										<Separator />

										{/* Sync Mode & Budget Mode integration */}
										<div className="space-y-2 rounded-lg bg-muted/40 p-2.5">
											<div className="flex items-center justify-between">
												<span className="font-medium">
													Sync Mode:{" "}
													{singleLoan.debt.syncMode === "balance-only"
														? "Balance Only"
														: singleLoan.debt.syncMode === "manual"
															? "Manual"
															: "Transactions + Balance"}
												</span>
												<Button
													size="sm"
													variant="outline"
													disabled={readOnly}
													onClick={() =>
														actions.toggleDebtAutoInterest(singleLoan.debt.id)
													}
													className="h-6 px-2 text-[10px]"
												>
													Auto-Interest:{" "}
													{singleLoan.debt.autoPostInterest ? "ON" : "OFF"}
												</Button>
											</div>
											<p className="text-[11px] leading-snug text-muted-foreground">
												{singleLoan.debt.autoPostInterest
													? `Auto-posts editable monthly Interest (${fmtMoney(singleLoan.monthlyInterestPreviewMinor, state.currency, state.hideAmounts)})`
													: "Auto-interest disabled so bank's authoritative balance is never overwritten; APR still powers this simulator."}
												{singleLoan.debt.escrowMinor > 0 &&
													` · Escrow ${fmtMoney(singleLoan.debt.escrowMinor, state.currency, state.hideAmounts)}/mo deducted before principal.`}
											</p>
											<div className="border-t pt-1.5 text-[11px]">
												{state.budgetMode === "zero-based" ? (
													<span>
														Zero-Based Pair:{" "}
														<strong>
															{singleLoan.debt.pairedZeroBasedCategory}
														</strong>{" "}
														(Monthly Debt Payment Target)
													</span>
												) : (
													<span>
														Forecast Link:{" "}
														<strong>
															{singleLoan.debt.trackingMode === "pay-down-goal"
																? "Pay Down Goal"
																: singleLoan.debt.trackingMode ===
																		"expense-category"
																	? `Expense Category (${singleLoan.debt.expenseCategoryName})`
																	: "Unplanned"}
														</strong>
													</span>
												)}
											</div>
										</div>
									</CardContent>
								</Card>
							</div>

							<div className="space-y-4 lg:col-span-8">
								<div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
									<Card>
										<CardContent className="p-3">
											<div className="text-[11px] text-muted-foreground">
												New Payoff Date
											</div>
											<div className="mt-0.5 text-base font-semibold">
												{singleLoan.simulated.payoffLabel}
											</div>
											<div className="text-[11px] text-emerald-600 dark:text-emerald-400">
												{formatDurationMonths(singleLoan.monthsSaved)} faster
											</div>
										</CardContent>
									</Card>
									<Card>
										<CardContent className="p-3">
											<div className="text-[11px] text-muted-foreground">
												Interest Saved
											</div>
											<div className="mt-0.5 text-base font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
												{fmtMoney(
													singleLoan.interestSavedMinor,
													state.currency,
													state.hideAmounts,
												)}
											</div>
											<div className="text-[11px] text-muted-foreground">
												vs baseline
											</div>
										</CardContent>
									</Card>
									<Card>
										<CardContent className="p-3">
											<div className="text-[11px] text-muted-foreground">
												Simulated Interest
											</div>
											<div className="mt-0.5 text-base font-semibold tabular-nums">
												{fmtMoney(
													singleLoan.simulated.totalInterestMinor,
													state.currency,
													state.hideAmounts,
												)}
											</div>
											<div className="text-[11px] text-muted-foreground">
												Base:{" "}
												{fmtCompactMoney(
													singleLoan.baseline.totalInterestMinor,
													state.currency,
													state.hideAmounts,
												)}
											</div>
										</CardContent>
									</Card>
									<Card>
										<CardContent className="p-3">
											<div className="text-[11px] text-muted-foreground">
												Monthly Payment
											</div>
											<div className="mt-0.5 text-base font-semibold tabular-nums">
												{fmtMoney(
													singleLoan.debt.minPaymentMinor +
														singleLoan.effectiveExtraMonthlyMinor,
													state.currency,
													state.hideAmounts,
												)}
											</div>
											<div className="text-[11px] text-muted-foreground">
												Min{" "}
												{fmtCompactMoney(
													singleLoan.debt.minPaymentMinor,
													state.currency,
													state.hideAmounts,
												)}
											</div>
										</CardContent>
									</Card>
								</div>

								<Card>
									<CardContent className="p-4">
										<SingleLoanAmortizationChart
											sim={singleLoan}
											currency={state.currency}
											hideAmounts={state.hideAmounts}
										/>
									</CardContent>
								</Card>

								<Card>
									<CardHeader className="flex flex-row items-center justify-between pb-2">
										<CardTitle className="text-sm">
											Amortization Schedule ({singleLoan.simulated.rows.length}{" "}
											months)
										</CardTitle>
										<Button
											size="sm"
											variant="ghost"
											onClick={() => setShowAmortRows((v) => !v)}
											className="h-7 text-xs"
										>
											{showAmortRows ? "Show first 12 months" : "Show all"}
										</Button>
									</CardHeader>
									<CardContent className="overflow-x-auto p-0">
										<table className="w-full text-left text-xs">
											<thead className="border-y bg-muted/40 text-muted-foreground">
												<tr>
													<th className="px-3 py-2">Month</th>
													<th className="px-3 py-2 text-right">Payment</th>
													<th className="px-3 py-2 text-right">Principal</th>
													<th className="px-3 py-2 text-right">Interest</th>
													{singleLoan.debt.escrowMinor > 0 && (
														<th className="px-3 py-2 text-right">Escrow</th>
													)}
													<th className="px-3 py-2 text-right">Ending Bal</th>
												</tr>
											</thead>
											<tbody className="divide-y tabular-nums">
												{(showAmortRows
													? singleLoan.simulated.rows
													: singleLoan.simulated.rows.slice(0, 12)
												).map((row) => (
													<tr key={row.month}>
														<td className="px-3 py-1.5 font-medium">
															{row.dateLabel}
														</td>
														<td className="px-3 py-1.5 text-right">
															{fmtMoney(
																row.paymentMinor,
																state.currency,
																state.hideAmounts,
															)}
														</td>
														<td className="px-3 py-1.5 text-right text-emerald-700 dark:text-emerald-400">
															{fmtMoney(
																row.principalMinor,
																state.currency,
																state.hideAmounts,
															)}
														</td>
														<td className="px-3 py-1.5 text-right text-rose-600 dark:text-rose-400">
															{fmtMoney(
																row.interestMinor,
																state.currency,
																state.hideAmounts,
															)}
														</td>
														{singleLoan.debt.escrowMinor > 0 && (
															<td className="px-3 py-1.5 text-right text-muted-foreground">
																{fmtMoney(
																	row.escrowMinor,
																	state.currency,
																	state.hideAmounts,
																)}
															</td>
														)}
														<td className="px-3 py-1.5 text-right font-medium">
															{fmtMoney(
																row.endingBalanceMinor,
																state.currency,
																state.hideAmounts,
															)}
														</td>
													</tr>
												))}
											</tbody>
										</table>
									</CardContent>
								</Card>
							</div>
						</div>
					)}
				</div>
			)}

			{/* Wide Slide-Over Goal Drawer (overrides sm:max-w-sm clamp!) */}
			<Sheet
				open={Boolean(activeSaveUp)}
				onOpenChange={(open) => {
					if (!open) setActiveGoalId(null);
				}}
			>
				<SheetContent
					side="right"
					className="w-full overflow-y-auto p-0 sm:max-w-xl"
				>
					{activeSaveUp && (
						<div className="flex h-full flex-col">
							<SheetHeader className="border-b p-4">
								<div className="flex items-center justify-between pr-8">
									<SheetTitle className="flex items-center gap-2">
										<GoalIcon
											icon={activeSaveUp.goal.icon}
											className="size-4"
										/>
										{activeSaveUp.goal.name}
									</SheetTitle>
									<GoalStatusBadge status={activeSaveUp.status} />
								</div>
								<SheetDescription className="text-xs">
									Funded{" "}
									<strong>
										{fmtMoney(
											activeSaveUp.netFundedMinor,
											state.currency,
											state.hideAmounts,
										)}
									</strong>{" "}
									of{" "}
									{fmtMoney(
										activeSaveUp.goal.targetMinor,
										state.currency,
										state.hideAmounts,
									)}{" "}
									· Target{" "}
									{formatMonthOffset(activeSaveUp.goal.targetMonthOffset)}
								</SheetDescription>

								<div className="mt-2 inline-flex rounded-lg border bg-muted/50 p-0.5 text-xs">
									{(
										[
											["allocations", "Fund Allocations"],
											["spend", "Spend from Goal"],
											["plan", "Monthly Plan & Growth"],
										] as const
									).map(([key, label]) => (
										<button
											key={key}
											type="button"
											onClick={() => setDrawerTab(key)}
											className={cn(
												"flex-1 rounded-md px-2.5 py-1 font-medium",
												drawerTab === key
													? "bg-background shadow-xs"
													: "text-muted-foreground",
											)}
										>
											{label}
										</button>
									))}
								</div>
							</SheetHeader>

							<div className="flex-1 space-y-4 p-4 text-xs">
								{drawerTab === "allocations" && (
									<>
										<p className="text-muted-foreground">
											Assign balances from any combination of savings, checking,
											or investment accounts. Over-allocating an account across
											goals triggers an immediate warning.
										</p>
										{goalsView.accountAllocations.map((aa) => {
											const existing = activeSaveUp.goal.allocations.find(
												(a) => a.accountId === aa.account.id,
											);
											const currentVal = existing
												? existing.fullBalance
													? aa.account.balanceMinor
													: existing.amountMinor
												: 0;
											return (
												<div
													key={aa.account.id}
													className={cn(
														"space-y-2 rounded-lg border p-3",
														aa.overAllocatedMinor > 0 &&
															"border-red-500/50 bg-red-500/5",
													)}
												>
													<div className="flex items-center justify-between gap-2">
														<div>
															<div className="font-medium">
																{aa.account.name}
															</div>
															<div className="text-[11px] text-muted-foreground">
																Balance{" "}
																{fmtMoney(
																	aa.account.balanceMinor,
																	state.currency,
																	state.hideAmounts,
																)}{" "}
																·{" "}
																{aa.overAllocatedMinor > 0 ? (
																	<span className="font-semibold text-red-600 dark:text-red-400">
																		Over by{" "}
																		{fmtMoney(
																			aa.overAllocatedMinor,
																			state.currency,
																			state.hideAmounts,
																		)}
																	</span>
																) : (
																	<span>
																		{fmtMoney(
																			aa.unallocatedMinor,
																			state.currency,
																			state.hideAmounts,
																		)}{" "}
																		unallocated
																	</span>
																)}
															</div>
														</div>
														<Button
															size="sm"
															variant={
																existing?.fullBalance ? "default" : "outline"
															}
															disabled={readOnly}
															onClick={() =>
																actions.toggleFullAccountBalance(
																	activeSaveUp.goal.id,
																	aa.account.id,
																)
															}
															className="h-7 px-2 text-[11px]"
														>
															{existing?.fullBalance
																? "Full Balance ✓"
																: "Full Account Balance"}
														</Button>
													</div>

													<div className="flex items-center gap-3">
														<input
															type="range"
															aria-label={`Allocate ${aa.account.name} to ${activeSaveUp.goal.name}`}
															min={0}
															max={aa.account.balanceMinor}
															step={10000}
															disabled={readOnly}
															value={currentVal}
															onChange={(e) =>
																actions.setAllocation(
																	activeSaveUp.goal.id,
																	aa.account.id,
																	Number(e.target.value),
																)
															}
															className="flex-1 accent-primary"
														/>
														<Input
															type="number"
															disabled={readOnly}
															value={Math.round(currentVal / 100)}
															onChange={(e) =>
																actions.setAllocation(
																	activeSaveUp.goal.id,
																	aa.account.id,
																	Number(e.target.value) * 100,
																)
															}
															className="h-7 w-24 text-right text-xs tabular-nums"
														/>
													</div>
												</div>
											);
										})}
									</>
								)}

								{drawerTab === "spend" && (
									<div className="space-y-3">
										<p className="text-muted-foreground">
											Linking an outflow as <strong>Spend from Goal</strong>{" "}
											reduces this goal&apos;s funded balance while keeping your
											monthly <strong>Actual</strong> budget spending clean.
										</p>
										{state.transactions.map((tx) => {
											const isLinkedHere =
												tx.linkedGoalId === activeSaveUp.goal.id;
											const isOutflow = tx.amountMinor < 0;
											return (
												<div
													key={tx.id}
													className="flex items-center justify-between gap-2 rounded-lg border p-2.5"
												>
													<div className="min-w-0">
														<div className="truncate font-medium">
															{tx.payee}
														</div>
														<div className="text-[11px] text-muted-foreground">
															{tx.date} · {tx.accountName}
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
															variant={isLinkedHere ? "secondary" : "outline"}
															disabled={readOnly}
															onClick={() =>
																actions.linkTransaction(
																	tx.id,
																	isLinkedHere ? null : activeSaveUp.goal.id,
																	isLinkedHere
																		? "none"
																		: isOutflow
																			? "spend-from-goal"
																			: "contribution",
																)
															}
															className="h-7 text-[11px]"
														>
															{isLinkedHere
																? "Linked ✓"
																: isOutflow
																	? "Spend from Goal"
																	: "Link Inflow"}
														</Button>
													</div>
												</div>
											);
										})}
									</div>
								)}

								{drawerTab === "plan" && (
									<div className="space-y-4">
										<div className="space-y-1.5">
											<Label className="text-xs">
												Monthly Planned Contribution (feeds Left to Budget)
											</Label>
											<div className="flex items-center gap-3">
												<input
													type="range"
													min={0}
													max={200000}
													step={2500}
													disabled={readOnly}
													value={activeSaveUp.goal.monthlyPlannedMinor}
													onChange={(e) =>
														actions.setSaveUpPlanned(
															activeSaveUp.goal.id,
															Number(e.target.value),
														)
													}
													className="flex-1 accent-primary"
												/>
												<span className="w-20 text-right font-semibold tabular-nums">
													{fmtMoney(
														activeSaveUp.goal.monthlyPlannedMinor,
														state.currency,
														state.hideAmounts,
													)}
												</span>
											</div>
										</div>

										<div className="space-y-1.5">
											<Label className="text-xs">
												Expected Annual Growth Rate (optional for savings /
												investments)
											</Label>
											<div className="flex items-center gap-3">
												<input
													type="range"
													min={0}
													max={1200}
													step={50}
													disabled={readOnly}
													value={activeSaveUp.goal.annualGrowthRateBps}
													onChange={(e) =>
														actions.setSaveUpGrowthRate(
															activeSaveUp.goal.id,
															Number(e.target.value),
														)
													}
													className="flex-1 accent-primary"
												/>
												<span className="w-16 text-right font-semibold tabular-nums">
													{(
														activeSaveUp.goal.annualGrowthRateBps / 100
													).toFixed(1)}
													%
												</span>
											</div>
										</div>

										<div className="rounded-lg border bg-card p-3">
											<div className="mb-1 flex items-center justify-between">
												<span className="font-medium">
													Projected at{" "}
													{formatMonthOffset(
														activeSaveUp.goal.targetMonthOffset,
													)}
												</span>
												<span className="font-semibold tabular-nums">
													{fmtMoney(
														activeSaveUp.projectedAtTargetMinor,
														state.currency,
														state.hideAmounts,
													)}
												</span>
											</div>
											<GoalProjectionSparkChart
												item={activeSaveUp}
												currency={state.currency}
												hideAmounts={state.hideAmounts}
											/>
										</div>
									</div>
								)}
							</div>
						</div>
					)}
				</SheetContent>
			</Sheet>
		</div>
	);
}

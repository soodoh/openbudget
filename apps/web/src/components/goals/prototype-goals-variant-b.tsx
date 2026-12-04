/**
 * THROWAWAY PROTOTYPE VARIANT B — do not merge to main.
 * Structure: High-density Matrix & Workbench (zero card gallery, zero drawers).
 * Top: Many-to-Many Account × Goal Allocation Matrix with live over-allocation column footers;
 * Middle: Inline Liability Tracking & Double-Count Guard Table + Spend-from-Goal Register;
 * Bottom (or tab): Simultaneous Side-by-Side Single-Loan & Multi-Debt Avalanche/Snowball Workbench.
 */
import {
	AlertTriangle,
	Flame,
	Landmark,
	ShieldAlert,
	Snowflake,
	Table2,
	TrendingDown,
} from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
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
	type LiabilityTrackingMode,
} from "./prototype-goals-data";
import {
	DoubleCountGuardBanner,
	fmtCompactMoney,
	fmtMoney,
	GOAL_ACCENT,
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

export function GoalsVariantB({
	state,
	goalsView,
	singleLoan,
	multiDebt,
	actions,
}: VariantProps) {
	const [section, setSection] = useState<"goals" | "loans">("goals");
	const readOnly = state.role === "viewer";

	const maxGanttMonths = Math.max(
		multiDebt.avalanche.totalMonths,
		multiDebt.snowball.totalMonths,
		1,
	);

	return (
		<div className="space-y-5">
			{/* Dense command header */}
			<div className="flex flex-col gap-3 rounded-xl border bg-card p-3.5 sm:flex-row sm:items-center sm:justify-between">
				<div>
					<div className="flex items-center gap-2">
						<Table2 className="size-4 text-primary" />
						<h1 className="text-base font-semibold sm:text-lg">
							Unified Allocation Matrix & Strategy Workbench
						</h1>
					</div>
					<p className="text-xs text-muted-foreground">
						Variant B: Inline spreadsheet-grade editing with zero drawers —
						compare all accounts × goals and single-loan × multi-debt
						simultaneously.
					</p>
				</div>

				<div className="flex shrink-0 items-center gap-1.5 rounded-lg border bg-muted/40 p-1 text-xs">
					<button
						type="button"
						onClick={() => setSection("goals")}
						className={cn(
							"rounded-md px-3 py-1.5 font-medium transition-colors",
							section === "goals"
								? "bg-background text-foreground shadow-xs"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						Allocation Matrix & Ledger
					</button>
					<button
						type="button"
						onClick={() => setSection("loans")}
						className={cn(
							"rounded-md px-3 py-1.5 font-medium transition-colors",
							section === "loans"
								? "bg-background text-foreground shadow-xs"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						Loan Workbench
					</button>
				</div>
			</div>

			{section === "goals" ? (
				state.budgetMode === "zero-based" ? (
					<ZeroBasedGoalsNotice
						onSwitchToForecast={() => actions.setBudgetMode("forecast")}
						onOpenLoanPlanner={() => setSection("loans")}
					/>
				) : (
					<div className="space-y-5">
						<DoubleCountGuardBanner
							conflicts={goalsView.doubleCountConflicts}
							currency={state.currency}
							hideAmounts={state.hideAmounts}
							readOnly={readOnly}
							onResolveToGoal={actions.resolveDoubleCountToGoal}
							onResolveToExpense={actions.resolveDoubleCountToExpense}
						/>

						{/* 1. MANY-TO-MANY ALLOCATION MATRIX */}
						<Card>
							<CardHeader className="flex flex-col gap-1 border-b pb-3 sm:flex-row sm:items-center sm:justify-between">
								<div>
									<CardTitle className="text-sm">
										Many-to-Many Fund Allocation Matrix (Save Up Goals ×
										Accounts)
									</CardTitle>
									<p className="text-xs text-muted-foreground">
										Edit dollar allocations inline across multiple accounts per
										goal. Column footers flag over-allocation instantly.
									</p>
								</div>
								<div className="text-xs tabular-nums text-muted-foreground">
									Total Planned Save Up:{" "}
									<strong className="text-foreground">
										{fmtMoney(
											state.saveUpGoals.reduce(
												(s, g) => s + g.monthlyPlannedMinor,
												0,
											),
											state.currency,
											state.hideAmounts,
										)}
										/mo
									</strong>
								</div>
							</CardHeader>

							{/* Desktop/Tablet Cross-Table */}
							<CardContent className="hidden overflow-x-auto p-0 md:block">
								<table className="w-full text-left text-xs">
									<thead className="border-b bg-muted/40 text-muted-foreground">
										<tr>
											<th className="min-w-44 px-3 py-2.5 font-medium">
												Save Up Goal
											</th>
											{goalsView.accountAllocations.map((aa) => (
												<th
													key={aa.account.id}
													className="min-w-36 px-3 py-2.5 text-right font-medium"
												>
													<div>{aa.account.name}</div>
													<div className="text-[10px] font-normal">
														Bal:{" "}
														{fmtCompactMoney(
															aa.account.balanceMinor,
															state.currency,
															state.hideAmounts,
														)}
													</div>
												</th>
											))}
											<th className="min-w-28 px-3 py-2.5 text-right font-medium">
												Planned / mo
											</th>
											<th className="min-w-36 px-3 py-2.5 text-right font-medium">
												Net Funded / Target
											</th>
											<th className="px-3 py-2.5 text-right font-medium">
												Status
											</th>
										</tr>
									</thead>
									<tbody className="divide-y">
										{goalsView.saveUpGoals.map((item) => (
											<tr key={item.goal.id} className="hover:bg-muted/20">
												<td className="px-3 py-2.5">
													<div className="flex items-center gap-2">
														<span
															className={cn(
																"size-2.5 rounded-full",
																GOAL_ACCENT[item.goal.accentColor].dot,
															)}
														/>
														<div>
															<div className="font-semibold">
																{item.goal.name}
															</div>
															<div className="text-[10px] text-muted-foreground">
																{formatMonthOffset(item.goal.targetMonthOffset)}
																{item.spendFromGoalMinor > 0 &&
																	` · -${fmtCompactMoney(item.spendFromGoalMinor, state.currency, state.hideAmounts)} spent`}
															</div>
														</div>
													</div>
												</td>

												{goalsView.accountAllocations.map((aa) => {
													const alloc = item.goal.allocations.find(
														(a) => a.accountId === aa.account.id,
													);
													const valMinor = alloc
														? alloc.fullBalance
															? aa.account.balanceMinor
															: alloc.amountMinor
														: 0;
													return (
														<td
															key={aa.account.id}
															className={cn(
																"px-3 py-2 text-right",
																aa.overAllocatedMinor > 0 &&
																	valMinor > 0 &&
																	"bg-red-500/5",
															)}
														>
															<div className="flex items-center justify-end gap-1">
																<Input
																	type="number"
																	aria-label={`${item.goal.name} allocation from ${aa.account.name}`}
																	disabled={readOnly}
																	value={Math.round(valMinor / 100)}
																	onChange={(e) =>
																		actions.setAllocation(
																			item.goal.id,
																			aa.account.id,
																			Number(e.target.value) * 100,
																		)
																	}
																	className="h-7 w-20 text-right text-xs tabular-nums"
																/>
																<button
																	type="button"
																	disabled={readOnly}
																	onClick={() =>
																		actions.toggleFullAccountBalance(
																			item.goal.id,
																			aa.account.id,
																		)
																	}
																	title="Toggle Full Account Balance"
																	className={cn(
																		"rounded border px-1.5 py-1 text-[10px] font-medium transition-colors",
																		alloc?.fullBalance
																			? "border-primary bg-primary text-primary-foreground"
																			: "text-muted-foreground hover:bg-muted",
																	)}
																>
																	Full
																</button>
															</div>
														</td>
													);
												})}

												<td className="px-3 py-2 text-right">
													<Input
														type="number"
														aria-label={`${item.goal.name} monthly planned`}
														disabled={readOnly}
														value={Math.round(
															item.goal.monthlyPlannedMinor / 100,
														)}
														onChange={(e) =>
															actions.setSaveUpPlanned(
																item.goal.id,
																Number(e.target.value) * 100,
															)
														}
														className="ml-auto h-7 w-20 text-right text-xs tabular-nums"
													/>
												</td>

												<td className="px-3 py-2 text-right tabular-nums">
													<div className="font-semibold">
														{fmtCompactMoney(
															item.netFundedMinor,
															state.currency,
															state.hideAmounts,
														)}{" "}
														/{" "}
														{fmtCompactMoney(
															item.goal.targetMinor,
															state.currency,
															state.hideAmounts,
														)}
													</div>
													<div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
														<div
															style={{ width: `${item.progressPct}%` }}
															className={cn(
																"h-full",
																GOAL_ACCENT[item.goal.accentColor].bar,
															)}
														/>
													</div>
												</td>

												<td className="px-3 py-2 text-right">
													<GoalStatusBadge status={item.status} />
												</td>
											</tr>
										))}
									</tbody>

									{/* Live Account Capacity Footer */}
									<tfoot className="border-t-2 bg-muted/40 font-medium">
										<tr>
											<td className="px-3 py-2.5 text-muted-foreground">
												Account Capacity Status
											</td>
											{goalsView.accountAllocations.map((aa) => {
												const isOver = aa.overAllocatedMinor > 0;
												return (
													<td
														key={aa.account.id}
														className={cn(
															"px-3 py-2.5 text-right tabular-nums",
															isOver && "bg-red-500/10",
														)}
													>
														{isOver ? (
															<div className="flex flex-col items-end gap-1">
																<span className="inline-flex items-center gap-1 font-semibold text-red-700 dark:text-red-300">
																	<AlertTriangle className="size-3" />+
																	{fmtMoney(
																		aa.overAllocatedMinor,
																		state.currency,
																		state.hideAmounts,
																	)}{" "}
																	OVER
																</span>
																<Button
																	size="sm"
																	variant="destructive"
																	disabled={readOnly}
																	onClick={() =>
																		actions.trimOverAllocation(aa.account.id)
																	}
																	className="h-6 px-2 text-[10px]"
																>
																	Fix Overflow
																</Button>
															</div>
														) : (
															<div>
																<div className="text-emerald-700 dark:text-emerald-400">
																	{fmtMoney(
																		aa.unallocatedMinor,
																		state.currency,
																		state.hideAmounts,
																	)}{" "}
																	free
																</div>
																<div className="text-[10px] text-muted-foreground">
																	{Math.round(
																		(aa.allocatedTotalMinor /
																			Math.max(1, aa.account.balanceMinor)) *
																			100,
																	)}
																	% allocated
																</div>
															</div>
														)}
													</td>
												);
											})}
											<td colSpan={3} className="px-3 py-2.5 text-right">
												<span className="text-muted-foreground">
													Left to Budget:{" "}
												</span>
												<span
													className={cn(
														"font-semibold tabular-nums",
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
											</td>
										</tr>
									</tfoot>
								</table>
							</CardContent>

							{/* Mobile Responsive Fallback */}
							<CardContent className="space-y-3 p-3 md:hidden">
								{goalsView.accountAllocations.map((aa) => (
									<div
										key={aa.account.id}
										className={cn(
											"space-y-2 rounded-lg border p-2.5 text-xs",
											aa.overAllocatedMinor > 0 &&
												"border-red-500/50 bg-red-500/5",
										)}
									>
										<div className="flex items-center justify-between">
											<span className="font-semibold">{aa.account.name}</span>
											{aa.overAllocatedMinor > 0 ? (
												<Button
													size="sm"
													variant="destructive"
													disabled={readOnly}
													onClick={() =>
														actions.trimOverAllocation(aa.account.id)
													}
													className="h-6 px-2 text-[10px]"
												>
													Fix +
													{fmtCompactMoney(
														aa.overAllocatedMinor,
														state.currency,
														state.hideAmounts,
													)}
												</Button>
											) : (
												<span className="tabular-nums text-muted-foreground">
													{fmtCompactMoney(
														aa.unallocatedMinor,
														state.currency,
														state.hideAmounts,
													)}{" "}
													free
												</span>
											)}
										</div>
										{state.saveUpGoals.map((g) => {
											const alloc = g.allocations.find(
												(a) => a.accountId === aa.account.id,
											);
											const val = alloc
												? alloc.fullBalance
													? aa.account.balanceMinor
													: alloc.amountMinor
												: 0;
											return (
												<div
													key={g.id}
													className="flex items-center justify-between gap-2"
												>
													<span className="truncate">{g.name}</span>
													<Input
														type="number"
														disabled={readOnly}
														value={Math.round(val / 100)}
														onChange={(e) =>
															actions.setAllocation(
																g.id,
																aa.account.id,
																Number(e.target.value) * 100,
															)
														}
														className="h-7 w-24 text-right text-xs tabular-nums"
													/>
												</div>
											);
										})}
									</div>
								))}
							</CardContent>
						</Card>

						{/* 2. INLINE LIABILITY TRACKING & DOUBLE-COUNT GUARD TABLE */}
						<Card>
							<CardHeader className="flex flex-col gap-1 border-b pb-3 sm:flex-row sm:items-center sm:justify-between">
								<div>
									<CardTitle className="text-sm">
										Liability Budget Tracking & Double-Count Guard
									</CardTitle>
									<p className="text-xs text-muted-foreground">
										Every debt is tracked either as a{" "}
										<strong>Pay Down Goal</strong> (non-expense transfer) or an{" "}
										<strong>Expense Category</strong> — never both in{" "}
										<strong>Left to Budget</strong>.
									</p>
								</div>
								<Button
									size="sm"
									variant="outline"
									disabled={readOnly}
									onClick={actions.triggerMortgageDoubleCountDemo}
									className="h-7 gap-1 text-xs"
								>
									<ShieldAlert className="size-3.5 text-amber-600" />
									Simulate Mortgage Conflict
								</Button>
							</CardHeader>
							<CardContent className="overflow-x-auto p-0">
								<table className="w-full text-left text-xs">
									<thead className="border-b bg-muted/40 text-muted-foreground">
										<tr>
											<th className="px-3 py-2 font-medium">Liability</th>
											<th className="px-3 py-2 text-right font-medium">
												Balance
											</th>
											<th className="px-3 py-2 text-right font-medium">APR</th>
											<th className="px-3 py-2 text-right font-medium">
												Min / mo
											</th>
											<th className="px-3 py-2 font-medium">
												Forecast Mode Tracking Path (Mutually Exclusive)
											</th>
										</tr>
									</thead>
									<tbody className="divide-y">
										{state.debts.map((debt) => {
											const modes: Array<{
												key: LiabilityTrackingMode;
												label: string;
											}> = [
												{ key: "pay-down-goal", label: "Pay Down Goal" },
												{
													key: "expense-category",
													label: `Category (${debt.expenseCategoryName})`,
												},
												{ key: "unplanned", label: "Unplanned" },
											];
											return (
												<tr
													key={debt.id}
													className={cn(
														debt.trackingMode === "both-conflict" &&
															"bg-amber-500/10",
													)}
												>
													<td className="px-3 py-2 font-medium">
														<div className="flex items-center gap-1.5">
															<Landmark className="size-3.5 text-muted-foreground" />
															{debt.name}
														</div>
													</td>
													<td className="px-3 py-2 text-right font-semibold tabular-nums">
														{fmtMoney(
															debt.balanceMinor,
															state.currency,
															state.hideAmounts,
														)}
													</td>
													<td className="px-3 py-2 text-right tabular-nums">
														{formatApr(debt.aprBps)}
													</td>
													<td className="px-3 py-2 text-right tabular-nums">
														{fmtMoney(
															debt.minPaymentMinor,
															state.currency,
															state.hideAmounts,
														)}
													</td>
													<td className="px-3 py-2">
														<div className="flex flex-wrap items-center gap-1">
															{modes.map((m) => (
																<button
																	key={m.key}
																	type="button"
																	disabled={readOnly}
																	onClick={() =>
																		actions.setLiabilityTrackingMode(
																			debt.id,
																			m.key,
																		)
																	}
																	className={cn(
																		"rounded-md border px-2 py-1 text-[11px] font-medium transition-colors",
																		debt.trackingMode === m.key
																			? "border-primary bg-primary text-primary-foreground"
																			: "bg-background text-muted-foreground hover:bg-muted",
																	)}
																>
																	{m.label}
																</button>
															))}
															{debt.trackingMode === "both-conflict" && (
																<Badge className="bg-amber-500/20 text-[10px] text-amber-800 dark:text-amber-300">
																	Double-Counted!
																</Badge>
															)}
														</div>
													</td>
												</tr>
											);
										})}
									</tbody>
								</table>
							</CardContent>
						</Card>

						{/* 3. SPEND FROM GOAL INLINE REGISTER */}
						<Card>
							<CardHeader className="flex flex-col gap-1 border-b pb-3 sm:flex-row sm:items-center sm:justify-between">
								<CardTitle className="text-sm">
									Spend from Goal & Contribution Register
								</CardTitle>
								<div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
									<span className="text-muted-foreground">
										Gross May Spend:{" "}
										{fmtMoney(
											state.baseMonthlyActualSpendingMinor,
											state.currency,
											state.hideAmounts,
										)}
									</span>
									<span className="font-semibold text-sky-700 dark:text-sky-300">
										Goal-Excluded: −
										{fmtMoney(
											goalsView.totalSpendFromGoalExcludedMinor,
											state.currency,
											state.hideAmounts,
										)}
									</span>
									<span className="font-semibold">
										Budget Actual:{" "}
										{fmtMoney(
											goalsView.adjustedMonthlyActualSpendingMinor,
											state.currency,
											state.hideAmounts,
										)}
									</span>
								</div>
							</CardHeader>
							<CardContent className="overflow-x-auto p-0">
								<table className="w-full text-left text-xs">
									<thead className="border-b bg-muted/40 text-muted-foreground">
										<tr>
											<th className="px-3 py-2">Date</th>
											<th className="px-3 py-2">Payee / Account</th>
											<th className="px-3 py-2 text-right">Amount</th>
											<th className="px-3 py-2">Goal Link</th>
										</tr>
									</thead>
									<tbody className="divide-y">
										{state.transactions.map((tx) => {
											const isOutflow = tx.amountMinor < 0;
											return (
												<tr key={tx.id}>
													<td className="px-3 py-2 text-muted-foreground">
														{tx.date}
													</td>
													<td className="px-3 py-2">
														<div className="font-medium">{tx.payee}</div>
														<div className="text-[10px] text-muted-foreground">
															{tx.accountName} · {tx.categoryName}
														</div>
													</td>
													<td className="px-3 py-2 text-right font-semibold tabular-nums">
														{fmtMoney(
															tx.amountMinor,
															state.currency,
															state.hideAmounts,
														)}
													</td>
													<td className="px-3 py-2">
														<div className="flex flex-wrap items-center gap-1">
															<button
																type="button"
																disabled={readOnly}
																onClick={() =>
																	actions.linkTransaction(tx.id, null, "none")
																}
																className={cn(
																	"rounded border px-2 py-0.5 text-[11px]",
																	!tx.linkedGoalId
																		? "border-primary bg-primary text-primary-foreground"
																		: "text-muted-foreground hover:bg-muted",
																)}
															>
																Normal Budget
															</button>
															{state.saveUpGoals.map((g) => {
																const active = tx.linkedGoalId === g.id;
																return (
																	<button
																		key={g.id}
																		type="button"
																		disabled={readOnly}
																		onClick={() =>
																			actions.linkTransaction(
																				tx.id,
																				g.id,
																				isOutflow
																					? "spend-from-goal"
																					: "contribution",
																			)
																		}
																		className={cn(
																			"rounded border px-2 py-0.5 text-[11px]",
																			active
																				? "border-sky-600 bg-sky-600 text-white"
																				: "text-muted-foreground hover:bg-muted",
																		)}
																	>
																		{isOutflow ? "Spend: " : "Fund: "}
																		{g.name}
																	</button>
																);
															})}
														</div>
													</td>
												</tr>
											);
										})}
									</tbody>
								</table>
							</CardContent>
						</Card>
					</div>
				)
			) : (
				/* SIMULTANEOUS SIDE-BY-SIDE LOAN WORKBENCH */
				<div className="space-y-4">
					{/* Pinned horizontal control bar */}
					<Card>
						<CardContent className="flex flex-col gap-4 p-4 lg:flex-row lg:items-center lg:justify-between">
							<div className="flex flex-wrap items-center gap-1.5">
								{state.debts.map((debt) => (
									<button
										key={debt.id}
										type="button"
										onClick={() =>
											actions.updateSingleLoanSim({ debtId: debt.id })
										}
										className={cn(
											"rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
											state.singleLoanSim.debtId === debt.id
												? "border-primary bg-primary text-primary-foreground"
												: "hover:bg-muted",
										)}
									>
										{debt.name} ({formatApr(debt.aprBps)})
									</button>
								))}
							</div>

							<div className="flex flex-wrap items-center gap-4 text-xs">
								<div className="flex items-center gap-2">
									<span className="text-muted-foreground">
										Multi-Debt Extra:
									</span>
									<input
										type="range"
										aria-label="Multi-debt extra monthly"
										min={0}
										max={200000}
										step={2500}
										value={state.multiDebtSim.extraMonthlyBudgetMinor}
										onChange={(e) =>
											actions.updateMultiDebtSim({
												extraMonthlyBudgetMinor: Number(e.target.value),
											})
										}
										className="w-28 accent-emerald-600"
									/>
									<span className="w-16 font-semibold tabular-nums">
										+
										{fmtCompactMoney(
											state.multiDebtSim.extraMonthlyBudgetMinor,
											state.currency,
											state.hideAmounts,
										)}
									</span>
								</div>
								<Button
									size="sm"
									variant="outline"
									onClick={actions.toggleIncludeMortgagePreset}
									className="h-7 text-xs"
								>
									{state.multiDebtSim.includedDebtIds.includes("debt-mortgage")
										? "Mortgage: Included"
										: "Mortgage: Excluded"}
								</Button>
							</div>
						</CardContent>
					</Card>

					{/* Side-by-side 2-column workbench */}
					<div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
						{/* Left Pane: Single Loan Inspector */}
						<Card>
							<CardHeader className="border-b pb-3">
								<div className="flex items-center justify-between gap-2">
									<div>
										<CardTitle className="text-sm">
											Single-Loan Inspector: {singleLoan.debt.name}
										</CardTitle>
										<p className="text-xs text-muted-foreground">
											{formatApr(singleLoan.debt.aprBps)} APR · Min{" "}
											{fmtMoney(
												singleLoan.debt.minPaymentMinor,
												state.currency,
												state.hideAmounts,
											)}
											/mo
											{singleLoan.debt.escrowMinor > 0 &&
												` (incl. ${fmtMoney(singleLoan.debt.escrowMinor, state.currency, state.hideAmounts)} escrow)`}
										</p>
									</div>
									<Badge variant="outline" className="text-[10px]">
										{singleLoan.debt.syncMode === "balance-only"
											? "Balance Only Sync"
											: "Auto-Interest Ready"}
									</Badge>
								</div>
							</CardHeader>
							<CardContent className="space-y-4 p-4 text-xs">
								<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
									<div className="space-y-1">
										<div className="flex justify-between">
											<span className="text-muted-foreground">
												Extra Monthly
											</span>
											<span className="font-semibold tabular-nums">
												+
												{fmtMoney(
													singleLoan.effectiveExtraMonthlyMinor,
													state.currency,
													state.hideAmounts,
												)}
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
											className="w-full accent-primary"
										/>
									</div>

									<div className="space-y-1">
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
								</div>

								<div className="grid grid-cols-3 gap-2 rounded-lg bg-muted/40 p-2.5 text-center">
									<div>
										<div className="text-[10px] text-muted-foreground">
											Payoff Date
										</div>
										<div className="font-semibold">
											{singleLoan.simulated.payoffLabel}
										</div>
									</div>
									<div>
										<div className="text-[10px] text-muted-foreground">
											Time Saved
										</div>
										<div className="font-semibold text-emerald-600 dark:text-emerald-400">
											{formatDurationMonths(singleLoan.monthsSaved)}
										</div>
									</div>
									<div>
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
									height={180}
								/>
							</CardContent>
						</Card>

						{/* Right Pane: Avalanche vs Snowball Head-to-Head Matrix + Gantt */}
						<Card>
							<CardHeader className="border-b pb-3">
								<div className="flex items-center justify-between gap-2">
									<div>
										<CardTitle className="flex items-center gap-1.5 text-sm">
											<TrendingDown className="size-4" />
											Multi-Debt Head-to-Head (Avalanche vs. Snowball)
										</CardTitle>
										<p className="text-xs text-muted-foreground">
											{multiDebt.selectedDebts.length} debts · Total{" "}
											{fmtMoney(
												multiDebt.totalStartingBalanceMinor,
												state.currency,
												state.hideAmounts,
											)}{" "}
											· Outlay{" "}
											{fmtMoney(
												multiDebt.totalMonthlyOutlayMinor,
												state.currency,
												state.hideAmounts,
											)}
											/mo
										</p>
									</div>
									{multiDebt.avalancheSavingsOverSnowballMinor > 0 && (
										<Badge className="bg-emerald-500/15 text-[10px] text-emerald-700 dark:text-emerald-300">
											Avalanche saves{" "}
											{fmtMoney(
												multiDebt.avalancheSavingsOverSnowballMinor,
												state.currency,
												state.hideAmounts,
											)}
										</Badge>
									)}
								</div>
							</CardHeader>
							<CardContent className="space-y-4 p-4 text-xs">
								<PayoffComparisonChart
									multiDebt={multiDebt}
									highlightedStrategy={state.multiDebtSim.highlightedStrategy}
									currency={state.currency}
									hideAmounts={state.hideAmounts}
									height={185}
								/>

								{/* Side-by-side Payoff Timeline Gantt */}
								<div className="space-y-2.5">
									<div className="flex items-center justify-between font-medium">
										<span>Per-Debt Payoff Timeline Comparison</span>
										<div className="flex items-center gap-3 text-[11px]">
											<span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
												<Flame className="size-3" /> Avalanche
											</span>
											<span className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-400">
												<Snowflake className="size-3" /> Snowball
											</span>
										</div>
									</div>

									{multiDebt.selectedDebts.map((debt) => {
										const avM = multiDebt.avalanche.milestones.find(
											(m) => m.debtId === debt.id,
										);
										const sbM = multiDebt.snowball.milestones.find(
											(m) => m.debtId === debt.id,
										);
										const avPct =
											((avM?.payoffMonth ?? 0) / maxGanttMonths) * 100;
										const sbPct =
											((sbM?.payoffMonth ?? 0) / maxGanttMonths) * 100;
										return (
											<div key={debt.id} className="space-y-1">
												<div className="flex items-center justify-between text-[11px]">
													<span className="font-medium">
														{debt.name}{" "}
														<span className="text-muted-foreground">
															({formatApr(debt.aprBps)})
														</span>
													</span>
													<span className="tabular-nums text-muted-foreground">
														Av: {avM?.payoffLabel} · Sb: {sbM?.payoffLabel}
													</span>
												</div>
												<div className="space-y-1">
													<div className="h-2 w-full overflow-hidden rounded-full bg-muted">
														<div
															style={{ width: `${avPct}%` }}
															className="h-full rounded-full bg-emerald-500 transition-all"
														/>
													</div>
													<div className="h-2 w-full overflow-hidden rounded-full bg-muted">
														<div
															style={{ width: `${sbPct}%` }}
															className="h-full rounded-full bg-sky-500 transition-all"
														/>
													</div>
												</div>
											</div>
										);
									})}
								</div>
							</CardContent>
						</Card>
					</div>
				</div>
			)}
		</div>
	);
}

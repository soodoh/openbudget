import {
	ArrowRight,
	Check,
	Clock,
	Home,
	Sparkles,
	TrendingDown,
	Zap,
} from "lucide-react";
import { useMemo, useState } from "react";
import { MultiDebtStrategyChart } from "@/components/loans/loan-charts";
import { formatMonthLabel } from "@/components/loans/loan-date-format";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	addMonths,
	DEBT_PAYOFF_STRATEGY_LABELS,
	type DebtPayoffStrategy,
	type Month,
} from "@/lib/contracts/common";
import type {
	CarryingCreditCardDto,
	LoanAccountDto,
} from "@/lib/contracts/loans";
import { useFormatAmount } from "@/lib/hide-amounts";
import {
	filterMultiDebtCandidates,
	formatAprPercent,
	formatDurationMonths,
	type LoanPlannerDebt,
	simulateMultiDebtStrategies,
} from "@/lib/planning/loan-planner";
import { cn } from "@/lib/utils";

export function StrategyArenaCanvas({
	loans,
	creditCards,
	currency,
	currentMonth,
	onSelectAccount,
	onOpenAddLoan,
	canCreateLoan,
}: {
	loans: LoanAccountDto[];
	creditCards: CarryingCreditCardDto[];
	currency: string;
	currentMonth: Month;
	onSelectAccount: (accountId: string) => void;
	onOpenAddLoan: () => void;
	canCreateLoan: boolean;
}) {
	const formatAmount = useFormatAmount();

	const [extraMonthlyMinor, setExtraMonthlyMinor] = useState(25_000);
	const [includeMortgages, setIncludeMortgages] = useState(true);
	const [excludedDebtIds, setExcludedDebtIds] = useState<Set<string>>(
		() => new Set(),
	);
	const [highlightedStrategy, setHighlightedStrategy] =
		useState<Exclude<DebtPayoffStrategy, "minimums">>("avalanche");
	const [scrubMonthOffset, setScrubMonthOffset] = useState(6);

	const allEligibleDebts = useMemo((): LoanPlannerDebt[] => {
		const list: LoanPlannerDebt[] = [];
		for (const loan of loans) {
			if (loan.principalBalance <= 0) continue;
			list.push({
				id: loan.accountId,
				name: loan.name,
				type: loan.type,
				principalMinor: loan.principalBalance,
				aprBasisPoints: loan.profile.aprBasisPoints,
				minimumPaymentMinor: loan.profile.minimumPayment,
				monthlyEscrowFeesMinor: loan.profile.monthlyEscrowFees,
			});
		}
		for (const card of creditCards) {
			if (
				card.principalBalance <= 0 ||
				card.aprBasisPoints === null ||
				card.minimumPayment === null
			) {
				continue;
			}
			list.push({
				id: card.accountId,
				name: card.name,
				type: "credit_card",
				principalMinor: card.principalBalance,
				aprBasisPoints: card.aprBasisPoints,
				minimumPaymentMinor: card.minimumPayment,
				monthlyEscrowFeesMinor: 0,
			});
		}
		return list;
	}, [loans, creditCards]);

	const unconfiguredCarryingCards = useMemo(
		() =>
			creditCards.filter(
				(c) =>
					c.principalBalance > 0 &&
					(c.aprBasisPoints === null || c.minimumPayment === null),
			),
		[creditCards],
	);

	const hasAnyMortgage = useMemo(
		() => allEligibleDebts.some((d) => d.type === "loan_mortgage"),
		[allEligibleDebts],
	);

	const visiblePoolDebts = useMemo(
		() =>
			allEligibleDebts.filter(
				(d) => includeMortgages || d.type !== "loan_mortgage",
			),
		[allEligibleDebts, includeMortgages],
	);

	const includedIds = useMemo(
		() =>
			visiblePoolDebts
				.filter((d) => !excludedDebtIds.has(d.id))
				.map((d) => d.id),
		[visiblePoolDebts, excludedDebtIds],
	);

	const activeDebts = useMemo(
		() =>
			filterMultiDebtCandidates(allEligibleDebts, {
				includeMortgages,
				includedDebtIds: includedIds,
			}),
		[allEligibleDebts, includeMortgages, includedIds],
	);

	const comparison = useMemo(
		() =>
			simulateMultiDebtStrategies({
				debts: activeDebts,
				extraMonthlyMinor,
				startMonth: currentMonth,
			}),
		[activeDebts, extraMonthlyMinor, currentMonth],
	);

	const maxScrubberMonths = Math.max(
		1,
		comparison.avalanche.totalMonths,
		comparison.snowball.totalMonths,
	);
	const clampedScrubMonth = Math.max(
		0,
		Math.min(maxScrubberMonths, scrubMonthOffset),
	);
	const scrubbedCalendarMonth = addMonths(currentMonth, clampedScrubMonth);

	const avalancheSnapshot =
		comparison.avalanche.snapshots[
			Math.min(clampedScrubMonth, comparison.avalanche.snapshots.length - 1)
		];
	const snowballSnapshot =
		comparison.snowball.snapshots[
			Math.min(clampedScrubMonth, comparison.snowball.snapshots.length - 1)
		];

	const activeMilestones =
		highlightedStrategy === "avalanche"
			? comparison.avalanche.payoffOrder
			: comparison.snowball.payoffOrder;

	function toggleDebtIncluded(id: string) {
		setExcludedDebtIds((prev) => {
			const next = new Set(prev);
			if (next.has(id)) next.delete(id);
			else next.add(id);
			return next;
		});
	}

	if (allEligibleDebts.length === 0) {
		return (
			<div
				className="space-y-4 rounded-xl border bg-card p-6 shadow-xs"
				data-testid="strategy-arena-empty"
			>
				<div className="space-y-1.5">
					<h2 className="text-xl font-semibold tracking-tight">
						Multi-Debt Strategy Arena
					</h2>
					<p className="text-sm text-muted-foreground">
						Add off-budget Loan Accounts or configure APR &amp; minimum payment
						on carrying-balance Credit Cards to compare Debt Avalanche vs. Debt
						Snowball payoff timelines.
					</p>
				</div>
				{unconfiguredCarryingCards.length > 0 && (
					<Alert>
						<AlertDescription className="flex flex-wrap items-center justify-between gap-2">
							<span>
								{unconfiguredCarryingCards.length} carrying-balance Credit Card
								{unconfiguredCarryingCards.length === 1 ? " needs" : "s need"}{" "}
								APR &amp; minimum payment terms before joining the Strategy
								Arena.
							</span>
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() =>
									onSelectAccount(unconfiguredCarryingCards[0].accountId)
								}
							>
								Configure {unconfiguredCarryingCards[0].name}
							</Button>
						</AlertDescription>
					</Alert>
				)}
				{canCreateLoan && (
					<Button type="button" onClick={onOpenAddLoan}>
						Add Loan Account
					</Button>
				)}
			</div>
		);
	}

	return (
		<div className="space-y-5" data-testid="strategy-arena-canvas">
			{/* Strategy Arena Header + Extra Budget Slider + Debt Inclusion Chips */}
			<div className="space-y-4 rounded-xl border bg-card p-5 shadow-xs">
				<div className="flex flex-wrap items-start justify-between gap-3">
					<div className="space-y-1">
						<div className="flex flex-wrap items-center gap-2">
							<h2 className="text-xl font-semibold tracking-tight">
								Multi-Debt Strategy Arena
							</h2>
							<Badge variant="secondary">
								{activeDebts.length} active debt
								{activeDebts.length === 1 ? "" : "s"}
							</Badge>
						</div>
						<p className="text-xs text-muted-foreground">
							Compare {DEBT_PAYOFF_STRATEGY_LABELS.avalanche} (highest APR
							first) vs. {DEBT_PAYOFF_STRATEGY_LABELS.snowball} (lowest balance
							first) as freed minimum payments roll forward automatically.
						</p>
					</div>

					{hasAnyMortgage && (
						<Button
							type="button"
							variant={includeMortgages ? "outline" : "secondary"}
							size="sm"
							aria-pressed={!includeMortgages}
							onClick={() => setIncludeMortgages((prev) => !prev)}
						>
							<Home className="size-3.5" />
							{includeMortgages ? "Exclude Mortgage" : "Include Mortgage"}
						</Button>
					)}
				</div>

				{/* Extra Monthly Debt Budget Slider */}
				<div className="space-y-2 rounded-lg border bg-muted/25 p-3.5">
					<div className="flex flex-wrap items-center justify-between gap-2 text-sm">
						<span className="font-medium">
							Extra Monthly Payoff Budget (above minimums)
						</span>
						<span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
							+ {formatAmount(extraMonthlyMinor, currency)} / mo
						</span>
					</div>
					<input
						type="range"
						aria-label="Extra Monthly Debt Budget"
						min={0}
						max={300_000}
						step={2_500}
						value={extraMonthlyMinor}
						onChange={(e) =>
							setExtraMonthlyMinor(Number.parseInt(e.target.value, 10))
						}
						className="w-full accent-emerald-600"
					/>
					<div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
						<span>
							Combined minimums:{" "}
							<span className="font-mono text-foreground">
								{formatAmount(comparison.totalMinimumPaymentsMinor, currency)}
							</span>
						</span>
						<span>
							Total monthly debt outlay:{" "}
							<span className="font-mono font-medium text-foreground">
								{formatAmount(comparison.totalMonthlyOutlayMinor, currency)}
							</span>
						</span>
					</div>
				</div>

				{/* Debt Inclusion Chips */}
				<div className="space-y-1.5">
					<p className="text-xs font-medium text-muted-foreground">
						Included Debts (toggle to test subsets)
					</p>
					<div className="flex flex-wrap gap-2">
						{visiblePoolDebts.map((debt) => {
							const included = !excludedDebtIds.has(debt.id);
							return (
								<button
									key={debt.id}
									type="button"
									aria-pressed={included}
									onClick={() => toggleDebtIncluded(debt.id)}
									className={cn(
										"inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors",
										included
											? "border-primary/40 bg-primary/10 font-medium text-foreground"
											: "border-border bg-muted/30 text-muted-foreground opacity-70",
									)}
								>
									{included && <Check className="size-3 text-primary" />}
									<span>{debt.name}</span>
									<span className="text-muted-foreground">
										({formatAprPercent(debt.aprBasisPoints)})
									</span>
									<span className="font-mono">
										{formatAmount(debt.principalMinor, currency)}
									</span>
								</button>
							);
						})}
					</div>
				</div>

				{unconfiguredCarryingCards.length > 0 && (
					<Alert>
						<AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
							<span>
								Carrying-balance card
								{unconfiguredCarryingCards.length === 1 ? "" : "s"} missing
								APR/minimum:{" "}
								{unconfiguredCarryingCards.map((c) => c.name).join(", ")}.
							</span>
							<Button
								type="button"
								variant="outline"
								size="xs"
								onClick={() =>
									onSelectAccount(unconfiguredCarryingCards[0].accountId)
								}
							>
								Configure Terms
							</Button>
						</AlertDescription>
					</Alert>
				)}
			</div>

			{activeDebts.length === 0 ? (
				<div className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground">
					Select at least one debt chip above (or toggle Include Mortgage) to
					compare payoff strategies.
				</div>
			) : (
				<>
					{/* Headline Avalanche vs. Snowball Comparison KPI Cards */}
					<div className="grid gap-4 md:grid-cols-2">
						<button
							type="button"
							data-testid="strategy-card-avalanche"
							onClick={() => setHighlightedStrategy("avalanche")}
							className={cn(
								"flex flex-col justify-between rounded-xl border bg-card p-4 text-left shadow-xs transition-all",
								highlightedStrategy === "avalanche"
									? "border-emerald-500 ring-1 ring-emerald-500/40"
									: "hover:border-foreground/30",
							)}
						>
							<div className="space-y-3">
								<div className="flex items-center justify-between gap-2">
									<div className="inline-flex items-center gap-1.5 font-semibold">
										<TrendingDown className="size-4 text-emerald-500" />
										{DEBT_PAYOFF_STRATEGY_LABELS.avalanche}
									</div>
									<Badge
										variant="secondary"
										className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
									>
										Highest APR First
									</Badge>
								</div>

								<div className="grid grid-cols-2 gap-3">
									<div>
										<p className="text-xs text-muted-foreground">
											Debt-Free Date
										</p>
										<p className="font-mono text-base font-semibold">
											{formatMonthLabel(comparison.avalanche.debtFreeMonth)}
										</p>
										<p className="text-[11px] text-muted-foreground">
											{formatDurationMonths(comparison.avalanche.totalMonths)} (
											{formatDurationMonths(
												comparison.avalancheMonthsSavedVsMinimums,
											)}{" "}
											saved)
										</p>
									</div>
									<div>
										<p className="text-xs text-muted-foreground">
											Total Interest
										</p>
										<p className="font-mono text-base font-semibold">
											{formatAmount(
												comparison.avalanche.totalInterestMinor,
												currency,
											)}
										</p>
										<p className="text-[11px] text-emerald-600 dark:text-emerald-400">
											Saves{" "}
											{formatAmount(
												comparison.avalancheInterestSavedVsMinimumsMinor,
												currency,
											)}{" "}
											vs. minimums
										</p>
									</div>
								</div>
							</div>

							<div className="mt-3 border-t pt-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
								<Sparkles className="mr-1 inline size-3.5" />
								{comparison.avalancheVsSnowballInterestDeltaMinor > 0 ? (
									<>
										Saves{" "}
										<span className="font-mono">
											{formatAmount(
												comparison.avalancheVsSnowballInterestDeltaMinor,
												currency,
											)}
										</span>{" "}
										more in interest than Snowball
									</>
								) : (
									"Matches Snowball on total interest cost"
								)}
							</div>
						</button>

						<button
							type="button"
							data-testid="strategy-card-snowball"
							onClick={() => setHighlightedStrategy("snowball")}
							className={cn(
								"flex flex-col justify-between rounded-xl border bg-card p-4 text-left shadow-xs transition-all",
								highlightedStrategy === "snowball"
									? "border-amber-500 ring-1 ring-amber-500/40"
									: "hover:border-foreground/30",
							)}
						>
							<div className="space-y-3">
								<div className="flex items-center justify-between gap-2">
									<div className="inline-flex items-center gap-1.5 font-semibold">
										<Zap className="size-4 text-amber-500" />
										{DEBT_PAYOFF_STRATEGY_LABELS.snowball}
									</div>
									<Badge
										variant="secondary"
										className="bg-amber-500/15 text-amber-800 dark:text-amber-300"
									>
										Lowest Balance First
									</Badge>
								</div>

								<div className="grid grid-cols-2 gap-3">
									<div>
										<p className="text-xs text-muted-foreground">
											Debt-Free Date
										</p>
										<p className="font-mono text-base font-semibold">
											{formatMonthLabel(comparison.snowball.debtFreeMonth)}
										</p>
										<p className="text-[11px] text-muted-foreground">
											{formatDurationMonths(comparison.snowball.totalMonths)} (
											{formatDurationMonths(
												comparison.snowballMonthsSavedVsMinimums,
											)}{" "}
											saved)
										</p>
									</div>
									<div>
										<p className="text-xs text-muted-foreground">
											Total Interest
										</p>
										<p className="font-mono text-base font-semibold">
											{formatAmount(
												comparison.snowball.totalInterestMinor,
												currency,
											)}
										</p>
										<p className="text-[11px] text-emerald-600 dark:text-emerald-400">
											Saves{" "}
											{formatAmount(
												comparison.snowballInterestSavedVsMinimumsMinor,
												currency,
											)}{" "}
											vs. minimums
										</p>
									</div>
								</div>
							</div>

							<div className="mt-3 border-t pt-2.5 text-xs font-medium text-amber-800 dark:text-amber-300">
								<Zap className="mr-1 inline size-3.5" />
								{comparison.snowballFirstPayoffAdvantageMonths > 0
									? `First debt paid off ${comparison.snowballFirstPayoffAdvantageMonths} mo sooner for an early momentum win`
									: "Same first-debt payoff speed as Avalanche"}
							</div>
						</button>
					</div>

					{/* Payoff-Order Badges + Multi-Line Chart */}
					<div className="space-y-4 rounded-xl border bg-card p-5 shadow-xs">
						<div className="space-y-2" data-testid="payoff-order-badges">
							<p className="text-xs font-semibold text-muted-foreground">
								{DEBT_PAYOFF_STRATEGY_LABELS[highlightedStrategy]} Payoff Order
							</p>
							<div className="flex flex-wrap items-center gap-1.5">
								{activeMilestones.map((m, idx) => (
									<div
										key={m.debtId}
										className="inline-flex items-center gap-1.5"
									>
										<Badge variant="outline" className="gap-1.5 py-1">
											<span className="font-mono text-[10px] font-bold text-primary">
												#{m.orderIndex}
											</span>
											<span>{m.debtName}</span>
											<span className="text-muted-foreground">
												({formatMonthLabel(m.payoffMonth)})
											</span>
										</Badge>
										{idx < activeMilestones.length - 1 && (
											<ArrowRight className="size-3 text-muted-foreground" />
										)}
									</div>
								))}
							</div>
						</div>

						<MultiDebtStrategyChart
							comparison={comparison}
							highlightedStrategy={highlightedStrategy}
							scrubMonthOffset={clampedScrubMonth}
							onScrubMonthChange={setScrubMonthOffset}
							currency={currency}
						/>
					</div>

					{/* Time Machine Month Scrubber */}
					<div
						className="space-y-4 rounded-xl border bg-card p-5 shadow-xs"
						data-testid="time-machine-panel"
					>
						<div className="flex flex-wrap items-center justify-between gap-3">
							<div className="space-y-0.5">
								<div className="flex items-center gap-2">
									<Clock className="size-4 text-primary" />
									<h3 className="text-sm font-semibold">
										Time Machine Month Scrubber
									</h3>
									<Badge variant="secondary" className="font-mono">
										Month {clampedScrubMonth} (
										{formatMonthLabel(scrubbedCalendarMonth)})
									</Badge>
								</div>
								<p className="text-xs text-muted-foreground">
									Scrub to any future month to inspect exact per-debt remaining
									balances side-by-side.
								</p>
							</div>

							<div className="flex items-center gap-1.5">
								<Button
									type="button"
									variant="outline"
									size="xs"
									onClick={() => setScrubMonthOffset(0)}
								>
									Start
								</Button>
								<Button
									type="button"
									variant="outline"
									size="xs"
									onClick={() =>
										setScrubMonthOffset(Math.round(maxScrubberMonths / 2))
									}
								>
									Midpoint
								</Button>
								<Button
									type="button"
									variant="outline"
									size="xs"
									onClick={() => setScrubMonthOffset(maxScrubberMonths)}
								>
									Debt-Free
								</Button>
							</div>
						</div>

						<input
							type="range"
							aria-label="Time Machine Month Scrubber"
							min={0}
							max={maxScrubberMonths}
							step={1}
							value={clampedScrubMonth}
							onChange={(e) =>
								setScrubMonthOffset(Number.parseInt(e.target.value, 10))
							}
							className="w-full accent-primary"
						/>

						<div className="grid gap-4 md:grid-cols-2">
							{/* Avalanche Snapshot Column */}
							<div className="space-y-2 rounded-lg border bg-muted/20 p-3.5">
								<div className="flex items-center justify-between border-b pb-2 text-xs font-semibold">
									<span>{DEBT_PAYOFF_STRATEGY_LABELS.avalanche}</span>
									<span className="font-mono">
										Total:{" "}
										{formatAmount(
											avalancheSnapshot?.totalRemainingMinor ?? 0,
											currency,
										)}
									</span>
								</div>
								<div className="space-y-2">
									{activeDebts.map((debt) => {
										const rem =
											avalancheSnapshot?.perDebtRemainingMinor[debt.id] ?? 0;
										return (
											<div
												key={debt.id}
												className="flex items-center justify-between gap-2 text-xs"
											>
												<button
													type="button"
													onClick={() => onSelectAccount(debt.id)}
													className="truncate font-medium hover:underline"
												>
													{debt.name}
												</button>
												{rem === 0 ? (
													<Badge
														variant="secondary"
														className="bg-emerald-500/15 font-mono text-[11px] text-emerald-700 dark:text-emerald-300"
													>
														PAID OFF ✓
													</Badge>
												) : (
													<span className="font-mono">
														{formatAmount(rem, currency)}
													</span>
												)}
											</div>
										);
									})}
								</div>
							</div>

							{/* Snowball Snapshot Column */}
							<div className="space-y-2 rounded-lg border bg-muted/20 p-3.5">
								<div className="flex items-center justify-between border-b pb-2 text-xs font-semibold">
									<span>{DEBT_PAYOFF_STRATEGY_LABELS.snowball}</span>
									<span className="font-mono">
										Total:{" "}
										{formatAmount(
											snowballSnapshot?.totalRemainingMinor ?? 0,
											currency,
										)}
									</span>
								</div>
								<div className="space-y-2">
									{activeDebts.map((debt) => {
										const rem =
											snowballSnapshot?.perDebtRemainingMinor[debt.id] ?? 0;
										return (
											<div
												key={debt.id}
												className="flex items-center justify-between gap-2 text-xs"
											>
												<button
													type="button"
													onClick={() => onSelectAccount(debt.id)}
													className="truncate font-medium hover:underline"
												>
													{debt.name}
												</button>
												{rem === 0 ? (
													<Badge
														variant="secondary"
														className="bg-emerald-500/15 font-mono text-[11px] text-emerald-700 dark:text-emerald-300"
													>
														PAID OFF ✓
													</Badge>
												) : (
													<span className="font-mono">
														{formatAmount(rem, currency)}
													</span>
												)}
											</div>
										);
									})}
								</div>
							</div>
						</div>
					</div>
				</>
			)}
		</div>
	);
}

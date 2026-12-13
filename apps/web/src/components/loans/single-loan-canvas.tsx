import { Link } from "@tanstack/react-router";
import {
	AlertTriangle,
	ArrowUpRight,
	CalendarClock,
	ChevronDown,
	ChevronUp,
	Link2,
	RefreshCw,
	Settings2,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
	CreditCardTermsDialog,
	LoanAccountDialog,
} from "@/components/loans/loan-account-dialog";
import { SingleLoanAmortizationChart } from "@/components/loans/loan-charts";
import { formatMonthLabel } from "@/components/loans/loan-date-format";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
	ACCOUNT_TYPE_LABELS,
	addMonths,
	BUDGET_MODE_LABELS,
	type BudgetMode,
	LOAN_WHAT_IF_TAB_LABELS,
	LOAN_WHAT_IF_TABS,
	type LoanWhatIfTab,
	type Month,
	SYNC_MODE_LABELS,
} from "@/lib/contracts/common";
import type {
	CarryingCreditCardDto,
	LoanAccountDto,
	LoanExpenseGroupDto,
} from "@/lib/contracts/loans";
import { useAmountEditsLocked, useFormatAmount } from "@/lib/hide-amounts";
import { useUpdateLoanAccount } from "@/lib/hooks/use-loans";
import {
	formatAprPercent,
	formatDurationMonths,
	solveSingleLoanWhatIf,
} from "@/lib/planning/loan-planner";

export type SelectedDebtItem =
	| { kind: "loan"; loan: LoanAccountDto }
	| { kind: "credit_card"; card: CarryingCreditCardDto };

export function SingleLoanCanvas({
	budgetId,
	budgetMode,
	currency,
	currentMonth,
	item,
	expenseGroups = [],
	readOnly,
}: {
	budgetId: string;
	budgetMode: BudgetMode;
	currency: string;
	currentMonth: Month;
	item: SelectedDebtItem;
	expenseGroups?: LoanExpenseGroupDto[];
	readOnly: boolean;
}) {
	const formatAmount = useFormatAmount();
	const amountLocked = useAmountEditsLocked(readOnly);
	const updateLoan = useUpdateLoanAccount(budgetId);

	const [whatIfTab, setWhatIfTab] = useState<LoanWhatIfTab>("extra_monthly");
	const [extraMonthlyMinor, setExtraMonthlyMinor] = useState(15_000);
	const [lumpSumMinor, setLumpSumMinor] = useState(100_000);
	const [lumpSumMonthOffset, setLumpSumMonthOffset] = useState(2);
	const [targetMonthsOverride, setTargetMonthsOverride] = useState<
		number | null
	>(null);
	const [showFullSchedule, setShowFullSchedule] = useState(false);
	const [editDialogOpen, setEditDialogOpen] = useState(false);

	const accountId =
		item.kind === "loan" ? item.loan.accountId : item.card.accountId;
	const name = item.kind === "loan" ? item.loan.name : item.card.name;
	const typeLabel =
		item.kind === "loan"
			? ACCOUNT_TYPE_LABELS[item.loan.type]
			: ACCOUNT_TYPE_LABELS.credit_card;
	const principalMinor =
		item.kind === "loan"
			? item.loan.principalBalance
			: item.card.principalBalance;
	const aprBasisPoints =
		item.kind === "loan"
			? item.loan.profile.aprBasisPoints
			: (item.card.aprBasisPoints ?? 0);
	const minimumPaymentMinor =
		item.kind === "loan"
			? item.loan.profile.minimumPayment
			: (item.card.minimumPayment ?? 0);
	const monthlyEscrowFeesMinor =
		item.kind === "loan" ? item.loan.profile.monthlyEscrowFees : 0;
	const paymentDueDay =
		item.kind === "loan"
			? item.loan.profile.paymentDueDay
			: item.card.paymentDueDay;

	const needsCreditCardTerms =
		item.kind === "credit_card" &&
		(item.card.aprBasisPoints === null || item.card.minimumPayment === null);

	const baselinePreview = useMemo(
		() =>
			solveSingleLoanWhatIf({
				tab: "extra_monthly",
				principalMinor,
				aprBasisPoints,
				minimumPaymentMinor,
				monthlyEscrowFeesMinor,
				startMonth: currentMonth,
				extraMonthlyMinor: 0,
			}).baseline,
		[
			principalMinor,
			aprBasisPoints,
			minimumPaymentMinor,
			monthlyEscrowFeesMinor,
			currentMonth,
		],
	);

	const defaultTargetMonths = Math.max(
		1,
		baselinePreview.months > 12
			? Math.max(6, baselinePreview.months - 12)
			: Math.max(1, Math.floor(baselinePreview.months * 0.75) || 12),
	);
	const effectiveTargetMonths = Math.min(
		Math.max(12, baselinePreview.months || 120),
		targetMonthsOverride ?? defaultTargetMonths,
	);

	const whatIf = useMemo(
		() =>
			solveSingleLoanWhatIf({
				tab: whatIfTab,
				principalMinor,
				aprBasisPoints,
				minimumPaymentMinor,
				monthlyEscrowFeesMinor,
				startMonth: currentMonth,
				extraMonthlyMinor,
				lumpSumMinor,
				lumpSumMonthOffset,
				targetMonths: effectiveTargetMonths,
			}),
		[
			whatIfTab,
			principalMinor,
			aprBasisPoints,
			minimumPaymentMinor,
			monthlyEscrowFeesMinor,
			currentMonth,
			extraMonthlyMinor,
			lumpSumMinor,
			lumpSumMonthOffset,
			effectiveTargetMonths,
		],
	);

	const visibleRows = showFullSchedule
		? whatIf.simulated.rows
		: whatIf.simulated.rows.slice(0, 12);

	return (
		<div className="space-y-5" data-testid="single-loan-canvas">
			{/* Header Card */}
			<div className="rounded-xl border bg-card p-5 shadow-xs">
				<div className="flex flex-wrap items-start justify-between gap-4">
					<div className="space-y-1.5">
						<div className="flex flex-wrap items-center gap-2">
							<h2 className="text-xl font-semibold tracking-tight">{name}</h2>
							<Badge variant="secondary">{typeLabel}</Badge>
							<Badge variant="outline">
								{item.kind === "loan" && item.loan.profile
									? `${formatAprPercent(item.loan.profile.aprBasisPoints)} APR`
									: item.kind === "credit_card" &&
											item.card.aprBasisPoints !== null
										? `${formatAprPercent(item.card.aprBasisPoints)} APR`
										: "APR not set"}
							</Badge>
							{paymentDueDay !== null && (
								<Badge variant="outline">Due Day {paymentDueDay}</Badge>
							)}
						</div>
						<p className="text-xs text-muted-foreground">
							{item.kind === "loan"
								? "Off-budget Loan Account · Principal tracked cleanly outside spending categories"
								: "Carrying-balance Credit Card Budget Account"}
						</p>
					</div>

					<div className="flex flex-wrap items-center gap-2">
						<Button
							variant="outline"
							size="sm"
							nativeButton={false}
							render={
								<Link
									to="/budgets/$budgetId/accounts/$accountId"
									params={{ budgetId, accountId }}
								/>
							}
						>
							View Register
							<ArrowUpRight className="size-3.5" />
						</Button>
						{!readOnly && (
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={amountLocked}
								onClick={() => setEditDialogOpen(true)}
							>
								<Settings2 className="size-3.5" />
								Edit Terms
							</Button>
						)}
					</div>
				</div>

				<div className="mt-4 grid grid-cols-1 gap-3 border-t pt-4 sm:grid-cols-3">
					<div>
						<p className="text-xs text-muted-foreground">Principal Balance</p>
						<p className="font-mono text-lg font-semibold">
							{formatAmount(principalMinor, currency)}
						</p>
					</div>
					<div>
						<p className="text-xs text-muted-foreground">Minimum Payment</p>
						<p className="font-mono text-lg font-semibold">
							{formatAmount(minimumPaymentMinor, currency)}
							<span className="text-xs font-normal text-muted-foreground">
								{" "}
								/ mo
							</span>
						</p>
						{monthlyEscrowFeesMinor > 0 && (
							<p className="text-[11px] text-muted-foreground">
								Includes {formatAmount(monthlyEscrowFeesMinor, currency)}{" "}
								monthly escrow/fees
							</p>
						)}
					</div>
					<div>
						<p className="text-xs text-muted-foreground">
							Baseline Payoff (Minimums)
						</p>
						<p className="font-mono text-lg font-semibold">
							{whatIf.baseline.negativeAmortization
								? "Payment < Interest"
								: formatMonthLabel(whatIf.baseline.payoffMonth)}
						</p>
						{!whatIf.baseline.negativeAmortization && (
							<p className="text-[11px] text-muted-foreground">
								{formatDurationMonths(whatIf.baseline.months)} ·{" "}
								{formatAmount(whatIf.baseline.totalInterestMinor, currency)}{" "}
								interest
							</p>
						)}
					</div>
				</div>
			</div>

			{needsCreditCardTerms && (
				<Alert>
					<AlertTriangle className="size-4" />
					<AlertDescription className="flex flex-wrap items-center justify-between gap-3">
						<span>
							Add APR and minimum monthly payment terms on this Credit Card to
							unlock exact payoff projections and include it in the Multi-Debt
							Strategy Arena.
						</span>
						{!readOnly && (
							<Button
								type="button"
								size="sm"
								disabled={amountLocked}
								onClick={() => setEditDialogOpen(true)}
							>
								Configure Payoff Terms
							</Button>
						)}
					</AlertDescription>
				</Alert>
			)}

			{whatIf.simulated.negativeAmortization && !needsCreditCardTerms && (
				<Alert variant="destructive">
					<AlertTriangle className="size-4" />
					<AlertDescription>
						Monthly payment after flat escrow/fees does not cover monthly
						interest (
						{formatAmount(whatIf.monthlyInterestPreviewMinor, currency)}
						). Increase extra monthly payment or update minimum payment terms to
						amortize principal.
					</AlertDescription>
				</Alert>
			)}

			{/* 3-Tab What-If Simulator + Amortization Chart */}
			<div className="space-y-5 rounded-xl border bg-card p-5 shadow-xs">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div>
						<h3 className="text-base font-semibold">
							What-If Payoff Simulator
						</h3>
						<p className="text-xs text-muted-foreground">
							Interactive local scenarios — adjust sliders to test extra
							payments without altering your ledger.
						</p>
					</div>
				</div>

				<Tabs
					value={whatIfTab}
					onValueChange={(value) => setWhatIfTab(value as LoanWhatIfTab)}
				>
					<TabsList className="grid w-full grid-cols-3">
						{LOAN_WHAT_IF_TABS.map((tab) => (
							<TabsTrigger key={tab} value={tab}>
								{LOAN_WHAT_IF_TAB_LABELS[tab]}
							</TabsTrigger>
						))}
					</TabsList>

					<TabsContent value="extra_monthly" className="pt-3">
						<div className="space-y-2 rounded-lg border bg-muted/25 p-3.5">
							<div className="flex flex-wrap items-center justify-between gap-2 text-sm">
								<span className="font-medium">Extra Monthly Principal</span>
								<span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
									+ {formatAmount(extraMonthlyMinor, currency)} / mo
								</span>
							</div>
							<input
								type="range"
								aria-label="Extra Monthly Payment"
								min={0}
								max={200_000}
								step={2_500}
								value={extraMonthlyMinor}
								onChange={(e) =>
									setExtraMonthlyMinor(Number.parseInt(e.target.value, 10))
								}
								className="w-full accent-emerald-600"
							/>
							<div className="flex justify-between text-xs text-muted-foreground">
								<span>Minimum only</span>
								<span>
									New monthly total:{" "}
									{formatAmount(
										minimumPaymentMinor + extraMonthlyMinor,
										currency,
									)}
								</span>
							</div>
						</div>
					</TabsContent>

					<TabsContent value="lump_sum" className="pt-3">
						<div className="grid gap-3 rounded-lg border bg-muted/25 p-3.5 sm:grid-cols-2">
							<div className="space-y-2">
								<div className="flex items-center justify-between text-sm">
									<span className="font-medium">One-Time Lump Sum</span>
									<span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
										{formatAmount(lumpSumMinor, currency)}
									</span>
								</div>
								<input
									type="range"
									aria-label="One-Time Lump Sum Amount"
									min={0}
									max={Math.max(
										100_000,
										Math.min(Math.max(100_000, principalMinor), 10_000_000),
									)}
									step={10_000}
									value={lumpSumMinor}
									onChange={(e) =>
										setLumpSumMinor(Number.parseInt(e.target.value, 10))
									}
									className="w-full accent-emerald-600"
								/>
							</div>

							<div className="space-y-2">
								<div className="flex items-center justify-between text-sm">
									<span className="font-medium">Payment Timing</span>
									<span className="font-mono text-xs font-semibold">
										Month {lumpSumMonthOffset} (
										{formatMonthLabel(
											addMonths(currentMonth, lumpSumMonthOffset),
										)}
										)
									</span>
								</div>
								<input
									type="range"
									aria-label="Lump Sum Month Offset"
									min={1}
									max={Math.max(2, Math.min(60, whatIf.baseline.months || 24))}
									step={1}
									value={lumpSumMonthOffset}
									onChange={(e) =>
										setLumpSumMonthOffset(Number.parseInt(e.target.value, 10))
									}
									className="w-full accent-emerald-600"
								/>
							</div>
						</div>
					</TabsContent>

					<TabsContent value="target_date" className="pt-3">
						<div className="space-y-2 rounded-lg border bg-muted/25 p-3.5">
							<div className="flex flex-wrap items-center justify-between gap-2 text-sm">
								<span className="inline-flex items-center gap-1.5 font-medium">
									<CalendarClock className="size-4 text-muted-foreground" />
									Target Payoff:{" "}
									{formatMonthLabel(
										addMonths(currentMonth, effectiveTargetMonths),
									)}{" "}
									({formatDurationMonths(effectiveTargetMonths)})
								</span>
								<span
									className="font-mono font-semibold text-emerald-600 dark:text-emerald-400"
									data-testid="target-date-required-extra"
								>
									Required Extra:{" "}
									{formatAmount(whatIf.effectiveExtraMonthlyMinor, currency)} /
									mo
								</span>
							</div>
							<input
								type="range"
								aria-label="Target Payoff Horizon"
								min={1}
								max={Math.max(12, whatIf.baseline.months || 120)}
								step={1}
								value={effectiveTargetMonths}
								onChange={(e) =>
									setTargetMonthsOverride(Number.parseInt(e.target.value, 10))
								}
								className="w-full accent-emerald-600"
							/>
							<div className="flex justify-between text-xs text-muted-foreground">
								<span>1 mo</span>
								<span>
									Required total monthly payment:{" "}
									{formatAmount(
										minimumPaymentMinor + whatIf.effectiveExtraMonthlyMinor,
										currency,
									)}
								</span>
							</div>
						</div>
					</TabsContent>
				</Tabs>

				{/* KPI Summary Cards */}
				<div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
					<div className="rounded-lg border bg-muted/20 p-3">
						<p className="text-xs text-muted-foreground">Payoff Date</p>
						<p className="mt-0.5 font-mono text-base font-semibold">
							{whatIf.simulated.negativeAmortization
								? "30+ yrs"
								: formatMonthLabel(whatIf.simulated.payoffMonth)}
						</p>
						<p className="text-[11px] text-muted-foreground">
							{formatDurationMonths(whatIf.simulated.months)}
						</p>
					</div>

					<div className="rounded-lg border bg-muted/20 p-3">
						<p className="text-xs text-muted-foreground">Time Saved</p>
						<p className="mt-0.5 font-mono text-base font-semibold text-emerald-600 dark:text-emerald-400">
							{formatDurationMonths(whatIf.monthsSaved)}
						</p>
						<p className="text-[11px] text-muted-foreground">
							vs. {formatDurationMonths(whatIf.baseline.months)} baseline
						</p>
					</div>

					<div className="rounded-lg border bg-muted/20 p-3">
						<p className="text-xs text-muted-foreground">Interest Saved</p>
						<p className="mt-0.5 font-mono text-base font-semibold text-emerald-600 dark:text-emerald-400">
							{formatAmount(whatIf.interestSavedMinor, currency)}
						</p>
						<p className="text-[11px] text-muted-foreground">
							vs. baseline minimums
						</p>
					</div>

					<div className="rounded-lg border bg-muted/20 p-3">
						<p className="text-xs text-muted-foreground">Total Interest</p>
						<p className="mt-0.5 font-mono text-base font-semibold">
							{formatAmount(whatIf.simulated.totalInterestMinor, currency)}
						</p>
						<p className="text-[11px] text-muted-foreground">
							over remaining term
						</p>
					</div>
				</div>

				{/* Hover-Scrubbable Amortization Chart */}
				<SingleLoanAmortizationChart
					startingPrincipalMinor={principalMinor}
					startMonth={currentMonth}
					baseline={whatIf.baseline}
					simulated={whatIf.simulated}
					currency={currency}
				/>
			</div>

			{/* Sync-Aware Interest Card (Loan Accounts) */}
			{item.kind === "loan" && (
				<div
					className="rounded-xl border bg-card p-5 shadow-xs"
					data-testid="sync-aware-interest-card"
				>
					<div className="flex flex-wrap items-start justify-between gap-4">
						<div className="space-y-1">
							<div className="flex flex-wrap items-center gap-2">
								<RefreshCw className="size-4 text-muted-foreground" />
								<h3 className="text-sm font-semibold">
									Sync-Aware Monthly Interest &amp; Escrow Posting
								</h3>
								<Badge variant="outline">
									{item.loan.syncMode === "manual"
										? "Manual Account"
										: SYNC_MODE_LABELS[item.loan.syncMode]}
								</Badge>
							</div>
							<p className="text-xs text-muted-foreground">
								{item.loan.syncMode === "balance_only"
									? "Linked in Balance Only mode — auto-interest defaults OFF so calculated estimates never fight your lender's authoritative synced balance. You can override this toggle anytime."
									: "Automatically posts an editable monthly interest (plus flat escrow/fees) entry on your due day so remaining principal tracks accurately."}
							</p>
							<p className="text-xs font-medium text-foreground">
								Estimated monthly interest:{" "}
								<span className="font-mono">
									{formatAmount(
										item.loan.estimatedMonthlyInterestMinor,
										currency,
									)}
								</span>
								{item.loan.profile.monthlyEscrowFees > 0 && (
									<>
										{" "}
										+{" "}
										<span className="font-mono">
											{formatAmount(
												item.loan.profile.monthlyEscrowFees,
												currency,
											)}
										</span>{" "}
										escrow/fees
									</>
								)}
								{item.loan.profile.lastInterestPostedMonth && (
									<span className="text-muted-foreground">
										{" "}
										· Last posted{" "}
										{formatMonthLabel(
											item.loan.profile.lastInterestPostedMonth,
										)}
									</span>
								)}
							</p>
						</div>

						<label className="inline-flex items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-xs font-semibold">
							<input
								type="checkbox"
								role="switch"
								aria-label="Auto-post monthly interest"
								className="size-4 accent-primary"
								checked={item.loan.profile.autoInterestEnabled}
								aria-checked={item.loan.profile.autoInterestEnabled}
								disabled={readOnly || updateLoan.isPending}
								onChange={(e) =>
									updateLoan.mutate({
										accountId: item.loan.accountId,
										autoInterestEnabled: e.target.checked,
									})
								}
							/>
							Auto-Interest{" "}
							{item.loan.profile.autoInterestEnabled ? "ON" : "OFF"}
						</label>
					</div>
				</div>
			)}

			{/* Zero-Based Mode Paired Category & Target Bridge Footer */}
			{item.kind === "loan" && budgetMode === "zero_based" && (
				<div
					className="rounded-xl border bg-card p-5 shadow-xs"
					data-testid="zero-based-loan-bridge"
				>
					<div className="flex flex-wrap items-start justify-between gap-4">
						<div className="space-y-1">
							<div className="flex flex-wrap items-center gap-2">
								<Link2 className="size-4 text-muted-foreground" />
								<h3 className="text-sm font-semibold">
									{BUDGET_MODE_LABELS.zero_based} Paired Expense Category &amp;
									Target
								</h3>
							</div>
							{item.loan.profile.pairedCategoryId ? (
								<div className="space-y-1 text-xs">
									<p className="text-foreground">
										Paired Category:{" "}
										<span className="font-semibold">
											{item.loan.profile.pairedCategoryName ??
												"Paired Category"}
										</span>{" "}
										· Monthly Debt Payment Target:{" "}
										<span className="font-mono font-semibold">
											{formatAmount(
												item.loan.profile.pairedTargetAmount ??
													item.loan.profile.minimumPayment,
												currency,
											)}
										</span>
									</p>
									<p className="text-muted-foreground">
										Transfers from Budget Accounts to this Loan Account remain
										categorized cash outflows and prefill this Category.
									</p>
								</div>
							) : (
								<p className="text-xs text-muted-foreground">
									Optionally pair this Loan Account 1:1 with an expense Category
									and keep a Monthly Debt Payment Target (&gt;= minimum payment)
									synced on the budget grid.
								</p>
							)}
						</div>

						{!readOnly && (
							<div className="flex items-center gap-2">
								<Button
									type="button"
									variant="outline"
									size="sm"
									disabled={amountLocked}
									onClick={() => setEditDialogOpen(true)}
								>
									{item.loan.profile.pairedCategoryId
										? "Edit Paired Category"
										: "Pair Expense Category"}
								</Button>
								{item.loan.profile.pairedCategoryId && (
									<Button
										type="button"
										variant="ghost"
										size="sm"
										disabled={amountLocked || updateLoan.isPending}
										onClick={() =>
											updateLoan.mutate({
												accountId: item.loan.accountId,
												pairedCategoryId: null,
											})
										}
									>
										Unpair
									</Button>
								)}
							</div>
						)}
					</div>
				</div>
			)}

			{/* Expandable Amortization Schedule Table */}
			<div
				className="rounded-xl border bg-card p-5 shadow-xs"
				data-testid="amortization-schedule"
			>
				<div className="flex flex-wrap items-center justify-between gap-2 pb-3">
					<div>
						<h3 className="text-sm font-semibold">Amortization Schedule</h3>
						<p className="text-xs text-muted-foreground">
							Flat monthly escrow/fees are deducted before interest and
							principal reduction.
						</p>
					</div>
					{whatIf.simulated.rows.length > 12 && (
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={() => setShowFullSchedule((prev) => !prev)}
						>
							{showFullSchedule ? (
								<>
									<ChevronUp className="size-3.5" />
									Show first 12 months
								</>
							) : (
								<>
									<ChevronDown className="size-3.5" />
									Show full schedule ({whatIf.simulated.rows.length} months)
								</>
							)}
						</Button>
					)}
				</div>

				{visibleRows.length === 0 ? (
					<p className="py-4 text-center text-xs text-muted-foreground">
						No amortization rows to display.
					</p>
				) : (
					<div className="overflow-x-auto rounded-lg border">
						<table className="w-full text-left text-xs">
							<thead className="border-b bg-muted/40 font-medium text-muted-foreground">
								<tr>
									<th scope="col" className="px-3 py-2">
										Month
									</th>
									<th scope="col" className="px-3 py-2 text-right">
										Payment
									</th>
									<th scope="col" className="px-3 py-2 text-right">
										Principal
									</th>
									<th scope="col" className="px-3 py-2 text-right">
										Interest
									</th>
									<th scope="col" className="px-3 py-2 text-right">
										Escrow
									</th>
									<th scope="col" className="px-3 py-2 text-right">
										Ending Balance
									</th>
								</tr>
							</thead>
							<tbody className="divide-y font-mono">
								{visibleRows.map((row) => (
									<tr key={row.monthOffset} className="hover:bg-muted/20">
										<td className="px-3 py-2 font-sans">
											<span className="font-medium">
												{formatMonthLabel(row.month)}
											</span>{" "}
											<span className="text-muted-foreground">
												(#{row.monthOffset})
											</span>
										</td>
										<td className="px-3 py-2 text-right">
											{formatAmount(row.paymentMinor, currency)}
										</td>
										<td className="px-3 py-2 text-right text-emerald-600 dark:text-emerald-400">
											{formatAmount(row.principalMinor, currency)}
										</td>
										<td className="px-3 py-2 text-right">
											{formatAmount(row.interestMinor, currency)}
										</td>
										<td className="px-3 py-2 text-right text-muted-foreground">
											{formatAmount(row.escrowMinor, currency)}
										</td>
										<td className="px-3 py-2 text-right font-semibold">
											{formatAmount(row.endingBalanceMinor, currency)}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</div>

			{/* Edit Terms Modals */}
			{!readOnly && item.kind === "loan" && (
				<LoanAccountDialog
					budgetId={budgetId}
					budgetMode={budgetMode}
					currency={currency}
					expenseGroups={expenseGroups}
					loan={item.loan}
					open={editDialogOpen}
					onOpenChange={setEditDialogOpen}
				/>
			)}
			{!readOnly && item.kind === "credit_card" && (
				<CreditCardTermsDialog
					budgetId={budgetId}
					currency={currency}
					card={item.card}
					open={editDialogOpen}
					onOpenChange={setEditDialogOpen}
				/>
			)}
		</div>
	);
}

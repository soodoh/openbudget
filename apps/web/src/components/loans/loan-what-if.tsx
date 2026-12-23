import { useId, useState } from "react";
import { formatGoalMonth } from "@/components/goals/goal-projection-chart";
import { goalSliderStep } from "@/components/goals/goal-slider-step";
import { MoneyInput } from "@/components/money-input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
	addMonths,
	isValidMonth,
	LOAN_WHAT_IF_TAB_LABELS,
	LOAN_WHAT_IF_TABS,
	type LoanWhatIfTab,
	type Minor,
	type Month,
} from "@/lib/contracts/common";
import {
	AMOUNT_MASK,
	useFormatAmount,
	useHideAmounts,
} from "@/lib/hide-amounts";
import {
	amortizeLoan,
	comparePayoffs,
	type ExtraPayments,
	type LoanAmortization,
	MAX_PAYOFF_MONTHS,
	type PayoffDebt,
	solveExtraMonthly,
} from "@/lib/planning/loan-planner";
import { AmortizationSchedule } from "./amortization-schedule";
import { LoanBalanceChart } from "./loan-balance-chart";
import { payoffDateLabel } from "./payoff-date-label";

/** The extra monthly slider reaches at least this many stops. */
const EXTRA_SLIDER_STOPS = 80;

/**
 * Tests payoff ideas on one debt: three tabs of inputs, what the active one
 * saves, and the balance chart and **Amortization Schedule** of that plan. The
 * inputs live only here, so nothing is saved.
 */
export function LoanWhatIf({
	loanName,
	debt,
	debtName,
	baseline,
	currentMonth,
	currency,
	showEscrow,
}: {
	loanName: string;
	debt: PayoffDebt;
	/** What to call it: a loan or a card balance. */
	debtName: string;
	/** `debt` repaid at its minimum payment. */
	baseline: LoanAmortization;
	currentMonth: Month;
	currency: string;
	/** False for a debt that can't have escrow or fees. */
	showEscrow: boolean;
}) {
	const formatAmount = useFormatAmount();
	const firstMonth = addMonths(currentMonth, 1);
	// Plans aren't projected further, so no later month can be picked.
	const lastMonth = addMonths(currentMonth, MAX_PAYOFF_MONTHS);
	const pickable = (month: string) =>
		isValidMonth(month) && month >= firstMonth && month <= lastMonth;

	const [tab, setTab] = useState<LoanWhatIfTab>("extra_monthly");
	const [extraMonthly, setExtraMonthly] = useState<Minor>(0);
	const [lumpSum, setLumpSum] = useState<Minor>(0);
	const [lumpMonth, setLumpMonth] = useState<string>(firstMonth);
	const [pickedTarget, setPickedTarget] = useState<string | null>(null);
	// Until one is picked, the target is one the loan already meets.
	const targetMonth =
		pickedTarget ?? baseline.payoffMonth ?? addMonths(currentMonth, 120);

	const requiredExtra =
		tab === "target_date" && pickable(targetMonth)
			? solveExtraMonthly(debt, currentMonth, targetMonth)
			: null;
	// The month the minimum payments already clear the loan, if a lump sum in
	// `lumpMonth` would come too late to add anything.
	const paidOffFirst =
		pickable(lumpMonth) &&
		baseline.payoffMonth !== null &&
		lumpMonth >= baseline.payoffMonth
			? baseline.payoffMonth
			: null;
	const extras: ExtraPayments = {
		extra_monthly: { extraMonthly },
		lump_sum:
			pickable(lumpMonth) && !paidOffFirst
				? { lumpSum: { month: lumpMonth, amount: lumpSum } }
				: {},
		target_date: { extraMonthly: requiredExtra ?? 0 },
	}[tab];
	const simulated = amortizeLoan(debt, currentMonth, extras);
	const savings = comparePayoffs(baseline, simulated);

	const plan = extras.extraMonthly
		? `Follows your simulated plan: the minimum payment plus ${formatAmount(extras.extraMonthly, currency)} extra every month.`
		: extras.lumpSum?.amount
			? `Follows your simulated plan: the minimum payment plus ${formatAmount(extras.lumpSum.amount, currency)} once in ${formatGoalMonth(extras.lumpSum.month)}.`
			: "Follows your simulated plan, which has no extra payments yet.";

	const step = goalSliderStep(currency);
	const toStop = (amount: Minor) => Math.ceil(amount / step) * step;
	const monthHint = `Pick a month from ${formatGoalMonth(firstMonth)} to ${formatGoalMonth(lastMonth)}.`;
	const monthProps = { min: firstMonth, max: lastMonth, hint: monthHint };

	return (
		<>
			<Card>
				<CardHeader>
					<CardTitle className="text-sm">What-If</CardTitle>
					<p className="text-xs text-muted-foreground">
						Try paying extra. Nothing here is saved.
					</p>
				</CardHeader>
				<CardContent className="space-y-4 text-xs">
					<Tabs
						value={tab}
						onValueChange={(value) => setTab(value as LoanWhatIfTab)}
					>
						<TabsList className="grid h-auto w-full grid-cols-3">
							{LOAN_WHAT_IF_TABS.map((value) => (
								<TabsTrigger
									key={value}
									value={value}
									className="text-xs whitespace-normal"
								>
									{LOAN_WHAT_IF_TAB_LABELS[value]}
								</TabsTrigger>
							))}
						</TabsList>

						<TabsContent value="extra_monthly">
							<AmountField
								label="Extra monthly amount"
								sliderLabel="Extra monthly payment"
								value={extraMonthly}
								sliderMax={Math.max(
									step * EXTRA_SLIDER_STOPS,
									toStop(debt.minimumPayment * 2),
								)}
								step={step}
								currency={currency}
								onChange={setExtraMonthly}
							/>
						</TabsContent>

						<TabsContent value="lump_sum" className="space-y-3">
							<AmountField
								label="Lump sum amount"
								sliderLabel="Lump sum size"
								value={lumpSum}
								sliderMax={toStop(debt.debtBalance)}
								step={step}
								currency={currency}
								onChange={setLumpSum}
							/>
							<MonthField
								label="Lump sum month"
								value={lumpMonth}
								invalid={!pickable(lumpMonth)}
								onChange={setLumpMonth}
								{...monthProps}
							/>
							{paidOffFirst && (
								<p className="text-muted-foreground">
									The minimum payments already pay this {debtName} off in{" "}
									{formatGoalMonth(paidOffFirst)}, so a lump sum in{" "}
									{formatGoalMonth(lumpMonth)} changes nothing.
								</p>
							)}
						</TabsContent>

						<TabsContent value="target_date" className="space-y-3">
							<MonthField
								label="Target payoff month"
								value={targetMonth}
								invalid={!pickable(targetMonth)}
								onChange={setPickedTarget}
								{...monthProps}
							/>
							<p>
								Required extra payment:{" "}
								<strong
									data-testid="what-if-required-extra"
									className="text-sm tabular-nums"
								>
									{requiredExtra === null
										? "—"
										: formatAmount(requiredExtra, currency)}
								</strong>{" "}
								a month
							</p>
						</TabsContent>
					</Tabs>

					<dl className="grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-3">
						<Figure
							testId="what-if-payoff-date"
							label="Payoff Date"
							value={payoffDateLabel(simulated)}
						/>
						<Figure
							testId="what-if-time-saved"
							label="Time Saved"
							value={savings ? timeSaved(savings.monthsSaved) : "—"}
						/>
						<Figure
							testId="what-if-interest-saved"
							label="Interest Saved"
							value={
								savings ? formatAmount(savings.interestSaved, currency) : "—"
							}
						/>
					</dl>
					{baseline.payoffMonths === null && (
						<p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2">
							The minimum payment alone doesn't pay this {debtName} off within
							50 years, so there is no baseline to compare.
						</p>
					)}

					<LoanBalanceChart
						loanName={loanName}
						debtBalance={debt.debtBalance}
						currentMonth={currentMonth}
						baseline={baseline}
						simulated={simulated}
						currency={currency}
					/>
				</CardContent>
			</Card>

			{simulated.payoffMonths !== null && (
				<AmortizationSchedule
					loanName={loanName}
					schedule={simulated.schedule}
					plan={plan}
					currency={currency}
					showEscrow={showEscrow}
				/>
			)}
		</>
	);
}

/** An amount typed or slid to. While amounts are hidden only the slider works. */
function AmountField({
	label,
	sliderLabel,
	value,
	sliderMax,
	step,
	currency,
	onChange,
}: {
	label: string;
	sliderLabel: string;
	value: Minor;
	sliderMax: Minor;
	step: Minor;
	currency: string;
	onChange: (value: Minor) => void;
}) {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	const id = useId();
	const [typed, setTyped] = useState(value);
	return (
		<div className="space-y-2">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<label htmlFor={id} className="font-medium">
					{label}
				</label>
				{hideAmounts ? (
					<Input
						id={id}
						value={AMOUNT_MASK}
						disabled
						className="h-8 w-28 text-xs"
					/>
				) : (
					<MoneyInput
						id={id}
						label={label}
						value={value}
						currency={currency}
						onChange={(amount) => {
							setTyped(amount);
							onChange(amount);
						}}
					/>
				)}
			</div>
			<input
				type="range"
				aria-label={sliderLabel}
				aria-valuetext={formatAmount(value, currency)}
				min={0}
				// A typed amount past the usual end stretches the track to it.
				max={Math.max(sliderMax, typed)}
				step={step}
				value={value}
				onChange={(event) => onChange(Number(event.target.value))}
				className="w-full accent-primary"
			/>
		</div>
	);
}

function MonthField({
	label,
	value,
	invalid,
	min,
	max,
	hint,
	onChange,
}: {
	label: string;
	value: string;
	invalid: boolean;
	min: Month;
	max: Month;
	/** What to say while `value` isn't a month between `min` and `max`. */
	hint: string;
	onChange: (value: string) => void;
}) {
	const id = useId();
	return (
		<div className="space-y-1">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<label htmlFor={id} className="font-medium">
					{label}
				</label>
				<Input
					id={id}
					type="month"
					value={value}
					min={min}
					max={max}
					aria-invalid={invalid}
					aria-describedby={invalid ? `${id}-hint` : undefined}
					onChange={(event) => onChange(event.target.value)}
					className="h-8 w-40 text-xs"
				/>
			</div>
			{invalid && (
				<p id={`${id}-hint`} className="text-destructive">
					{hint}
				</p>
			)}
		</div>
	);
}

function Figure({
	testId,
	label,
	value,
}: {
	testId: string;
	label: string;
	value: string;
}) {
	return (
		<div className="space-y-0.5">
			<dt className="text-muted-foreground">{label}</dt>
			<dd data-testid={testId} className="text-base font-semibold tabular-nums">
				{value}
			</dd>
		</div>
	);
}

/** "9 months sooner", "2 years 1 month sooner" or "0 months". */
function timeSaved(months: number): string {
	const count = (amount: number, unit: string) =>
		`${amount} ${unit}${amount === 1 ? "" : "s"}`;
	const years = Math.floor(months / 12);
	const parts = [
		years > 0 && count(years, "year"),
		(months % 12 > 0 || years === 0) && count(months % 12, "month"),
	].filter(Boolean);
	return `${parts.join(" ")}${months > 0 ? " sooner" : ""}`;
}

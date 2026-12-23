import { formatGoalMonth } from "@/components/goals/goal-projection-chart";
import { goalSliderStep } from "@/components/goals/goal-slider-step";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
	type Minor,
	type Month,
	PAYOFF_STRATEGY_LABELS,
	type PayoffStrategy,
} from "@/lib/contracts/common";
import { useAmountEditsLocked, useFormatAmount } from "@/lib/hide-amounts";
import {
	combinedMinimumPayment,
	comparePayoffStrategies,
	compareStrategies,
	type PayoffDebt,
	type PayoffPlan,
	ROLLOVER_STRATEGIES,
	type RolloverStrategy,
	type StrategyComparison,
} from "@/lib/planning/loan-planner";
import { cn } from "@/lib/utils";
import { AddTermsButton } from "./add-terms-button";
import { TimeMachine } from "./time-machine";
import { type PlannerLoan, payoffTerms } from "./use-planner-loans";

/** The Arena's item ID in the planner rail, which no account ID can be. */
export const STRATEGY_ARENA_ID = "strategy-arena";

/** What the user has chosen to compare. It never leaves the browser. */
export interface ArenaInputs {
	extraMonthly: Minor;
	/** Debts switched off by their chip, whatever the mortgage toggle says. */
	excludedIds: readonly string[];
	includeMortgage: boolean;
}

export const DEFAULT_ARENA_INPUTS: ArenaInputs = {
	extraMonthly: 0,
	excludedIds: [],
	includeMortgage: true,
};

/**
 * The extra budget slider counts positions rather than money, so that it gives
 * no amount away under **Hide Amounts**.
 */
const SLIDER_STOPS = 80;

type ComparedDebt = PayoffDebt & { name: string; isMortgage: boolean };

/**
 * **Avalanche** against **Snowball** for every debt that has a minimum payment,
 * with the debts and the extra monthly budget chosen here.
 */
export function StrategyArena({
	budgetId,
	loans,
	inputs,
	onInputsChange,
	currentMonth,
	currency,
	readOnly,
}: {
	budgetId: string;
	loans: readonly PlannerLoan[];
	inputs: ArenaInputs;
	onInputsChange: (inputs: ArenaInputs) => void;
	currentMonth: Month;
	currency: string;
	readOnly: boolean;
}) {
	const debts: ComparedDebt[] = [];
	const missingTerms: PlannerLoan[] = [];
	for (const loan of loans) {
		if (loan.debtBalance === 0) continue;
		const terms = payoffTerms(loan);
		if (!terms || terms.minimumPayment === 0) {
			missingTerms.push(loan);
			continue;
		}
		debts.push({
			...terms,
			id: loan.account.id,
			name: loan.account.name,
			isMortgage: loan.account.type === "loan_mortgage",
			debtBalance: loan.debtBalance,
		});
	}
	const isIncluded = ({ id, isMortgage }: ComparedDebt) =>
		!inputs.excludedIds.includes(id) && (inputs.includeMortgage || !isMortgage);
	const included = debts.filter(isIncluded);

	return (
		<div className="space-y-4">
			<Card>
				<CardHeader>
					<CardTitle>
						<h2 className="text-lg font-semibold">Strategy Arena</h2>
					</CardTitle>
					<p className="text-xs text-muted-foreground">
						Avalanche pays the highest APR first. Snowball pays in order of the
						lowest balance today. Both pay every minimum plus your extra, and a
						paid-off debt's payment rolls into the rest.
					</p>
				</CardHeader>
				<CardContent className="space-y-4 text-xs">
					{debts.length === 0 ? (
						<p className="text-sm">
							No debts to compare yet. A Loan Account or card balance shows here
							once it has a minimum payment and something left to pay.
						</p>
					) : (
						<>
							<ExtraBudgetSlider
								value={inputs.extraMonthly}
								minimums={combinedMinimumPayment(debts)}
								includedMinimums={combinedMinimumPayment(included)}
								currency={currency}
								onChange={(extraMonthly) =>
									onInputsChange({ ...inputs, extraMonthly })
								}
							/>
							<DebtChoices
								debts={debts}
								inputs={inputs}
								isIncluded={isIncluded}
								onInputsChange={onInputsChange}
							/>
						</>
					)}
					{missingTerms.length > 0 && (
						<MissingDebts
							budgetId={budgetId}
							loans={missingTerms}
							currency={currency}
							readOnly={readOnly}
						/>
					)}
				</CardContent>
			</Card>

			{debts.length > 0 &&
				(included.length === 0 ? (
					<Card>
						<CardContent className="text-sm">
							Every debt is excluded. Include at least one to compare.
						</CardContent>
					</Card>
				) : (
					<Comparison
						debts={included}
						extraMonthly={toStop(
							inputs.extraMonthly,
							combinedMinimumPayment(debts),
							currency,
						)}
						currentMonth={currentMonth}
						currency={currency}
					/>
				))}
		</div>
	);
}

/**
 * What one slider position is worth: enough that the far end reaches every
 * debt's minimum payment together.
 */
function stopAmount(minimums: Minor, currency: string): Minor {
	const step = goalSliderStep(currency);
	return step * Math.max(1, Math.ceil(minimums / (step * SLIDER_STOPS)));
}

/** The extra budget the slider shows for a chosen one. */
function toStop(extra: Minor, minimums: Minor, currency: string): Minor {
	const size = stopAmount(minimums, currency);
	return Math.min(SLIDER_STOPS, Math.round(extra / size)) * size;
}

function ExtraBudgetSlider({
	value,
	minimums,
	includedMinimums,
	currency,
	onChange,
}: {
	value: Minor;
	/** Of every debt listed, which sets the scale so chips don't move it. */
	minimums: Minor;
	includedMinimums: Minor;
	currency: string;
	onChange: (value: Minor) => void;
}) {
	const formatAmount = useFormatAmount();
	const size = stopAmount(minimums, currency);
	const extra = toStop(value, minimums, currency);
	return (
		<div className="space-y-1.5">
			<div className="flex items-center justify-between gap-2">
				<label htmlFor="arena-extra" className="font-medium">
					Extra monthly budget
				</label>
				<span className="text-base font-semibold tabular-nums">
					{formatAmount(extra, currency)}
				</span>
			</div>
			<input
				id="arena-extra"
				type="range"
				min={0}
				max={SLIDER_STOPS}
				step={1}
				value={extra / size}
				aria-valuetext={formatAmount(extra, currency)}
				onChange={(event) => onChange(Number(event.target.value) * size)}
				className="w-full accent-primary"
			/>
			<p className="text-[11px] text-muted-foreground">
				On top of {formatAmount(includedMinimums, currency)} in minimum
				payments, escrow and fees included.
			</p>
		</div>
	);
}

function DebtChoices({
	debts,
	inputs,
	isIncluded,
	onInputsChange,
}: {
	debts: readonly ComparedDebt[];
	inputs: ArenaInputs;
	isIncluded: (debt: ComparedDebt) => boolean;
	onInputsChange: (inputs: ArenaInputs) => void;
}) {
	const toggle = (id: string) =>
		onInputsChange({
			...inputs,
			excludedIds: inputs.excludedIds.includes(id)
				? inputs.excludedIds.filter((excluded) => excluded !== id)
				: [...inputs.excludedIds, id],
		});
	return (
		<div className="space-y-2">
			<fieldset className="flex flex-wrap gap-1.5">
				<legend className="sr-only">Debts to include</legend>
				{debts.map((debt) => {
					const pressed = isIncluded(debt);
					return (
						<button
							key={debt.id}
							type="button"
							aria-pressed={pressed}
							disabled={debt.isMortgage && !inputs.includeMortgage}
							onClick={() => toggle(debt.id)}
							className={cn(
								"max-w-full truncate rounded-full border px-3 py-1 font-medium transition-colors disabled:opacity-50",
								pressed
									? "border-primary bg-primary text-primary-foreground"
									: "text-muted-foreground line-through hover:bg-muted/60",
							)}
						>
							{debt.name}
						</button>
					);
				})}
			</fieldset>
			{debts.some(({ isMortgage }) => isMortgage) && (
				<fieldset className="flex flex-wrap gap-1">
					<legend className="sr-only">Mortgage</legend>
					{[true, false].map((includeMortgage) => (
						<Button
							key={String(includeMortgage)}
							type="button"
							size="sm"
							variant={
								inputs.includeMortgage === includeMortgage
									? "secondary"
									: "ghost"
							}
							aria-pressed={inputs.includeMortgage === includeMortgage}
							onClick={() => onInputsChange({ ...inputs, includeMortgage })}
							className="h-7 text-xs"
						>
							{includeMortgage ? "Include Mortgage" : "Exclude Mortgage"}
						</Button>
					))}
				</fieldset>
			)}
		</div>
	);
}

function MissingDebts({
	budgetId,
	loans,
	currency,
	readOnly,
}: {
	budgetId: string;
	loans: readonly PlannerLoan[];
	currency: string;
	readOnly: boolean;
}) {
	const amountLocked = useAmountEditsLocked(readOnly);
	return (
		<div className="space-y-2 border-t pt-3">
			<p className="font-medium">Not included</p>
			<p className="text-muted-foreground">
				These need terms, including a minimum payment, before they can be
				compared.
				{readOnly
					? " An Owner or Editor can add them."
					: amountLocked && " Show amounts to add them."}
			</p>
			<ul aria-label="Not included" className="space-y-1.5">
				{loans.map((loan) => (
					<li
						key={loan.account.id}
						className="flex flex-wrap items-center justify-between gap-2"
					>
						<span className="min-w-0 truncate">{loan.account.name}</span>
						{!readOnly && (
							<AddTermsButton
								budgetId={budgetId}
								loan={loan}
								currency={currency}
								disabled={amountLocked}
								nameDebt
							/>
						)}
					</li>
				))}
			</ul>
		</div>
	);
}

function Comparison({
	debts,
	extraMonthly,
	currentMonth,
	currency,
}: {
	debts: readonly ComparedDebt[];
	extraMonthly: Minor;
	currentMonth: Month;
	currency: string;
}) {
	const plans = comparePayoffStrategies({ debts, extraMonthly, currentMonth });
	const comparison = compareStrategies(plans);
	return (
		<>
			{debts.length === 1 && (
				<p className="text-xs text-muted-foreground">
					With one debt, Avalanche and Snowball are the same plan. Include
					another to compare them.
				</p>
			)}
			<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
				{ROLLOVER_STRATEGIES.map((strategy) => (
					<PlanCard
						key={strategy}
						strategy={strategy}
						plan={plans[strategy]}
						saved={comparison.interestSaved[strategy]}
						currency={currency}
					/>
				))}
				<PlanCard
					strategy="minimums"
					plan={plans.minimums}
					currency={currency}
				/>
				{debts.length > 1 && (
					<DifferenceCard
						plans={plans}
						comparison={comparison}
						currency={currency}
					/>
				)}
			</div>
			<Card>
				<CardHeader>
					<CardTitle>
						<h3 className="text-sm font-semibold">Payoff order</h3>
					</CardTitle>
				</CardHeader>
				<CardContent className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
					{ROLLOVER_STRATEGIES.map((strategy) => (
						<PayoffOrder
							key={strategy}
							strategy={strategy}
							plan={plans[strategy]}
							debts={debts}
						/>
					))}
				</CardContent>
			</Card>
			<TimeMachine
				plans={plans}
				debts={debts}
				currentMonth={currentMonth}
				currency={currency}
			/>
		</>
	);
}

function PlanCard({
	strategy,
	plan,
	saved,
	currency,
}: {
	strategy: PayoffStrategy;
	plan: PayoffPlan;
	/** Interest saved against Minimums Only, which has nothing to save on. */
	saved?: Minor | null;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	const label = PAYOFF_STRATEGY_LABELS[strategy];
	const figure = "text-base font-semibold tabular-nums";
	return (
		<Card size="sm" role="region" aria-label={label}>
			<CardHeader>
				<CardTitle>
					<h3 className="text-sm font-semibold">{label}</h3>
				</CardTitle>
			</CardHeader>
			<CardContent className="text-xs">
				{plan.totalInterest === null || !plan.payoffMonth ? (
					<p className="font-semibold">Not debt-free within 50 years</p>
				) : (
					<dl className="space-y-2">
						<div>
							<dt className="text-muted-foreground">Debt-free date</dt>
							<dd className={figure}>{formatGoalMonth(plan.payoffMonth)}</dd>
						</div>
						<div>
							<dt className="text-muted-foreground">Total interest</dt>
							<dd className={figure}>
								{formatAmount(plan.totalInterest, currency)}
							</dd>
						</div>
						{saved !== undefined && (
							<div>
								<dt className="text-muted-foreground">
									Interest saved vs. minimums
								</dt>
								{saved === null ? (
									<dd>Minimums alone never pay these off</dd>
								) : (
									<dd className={figure}>{formatAmount(saved, currency)}</dd>
								)}
							</div>
						)}
					</dl>
				)}
			</CardContent>
		</Card>
	);
}

function DifferenceCard({
	plans,
	comparison: { interestDifference, snowballFirstPayoffLead },
	currency,
}: {
	plans: Record<PayoffStrategy, PayoffPlan>;
	comparison: StrategyComparison;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	const label = `${PAYOFF_STRATEGY_LABELS.avalanche} vs. ${PAYOFF_STRATEGY_LABELS.snowball}`;
	return (
		<Card size="sm" role="region" aria-label={label}>
			<CardHeader>
				<CardTitle>
					<h3 className="text-sm font-semibold">{label}</h3>
				</CardTitle>
			</CardHeader>
			<CardContent className="space-y-2 text-xs">
				<p className="text-base font-semibold">
					{!interestDifference
						? "No interest comparison: a plan isn't debt-free within 50 years."
						: interestDifference.cheaper
							? `${PAYOFF_STRATEGY_LABELS[interestDifference.cheaper]} is ${formatAmount(interestDifference.amount, currency)} cheaper`
							: "Both cost the same interest"}
				</p>
				<p>{firstPayoffSentence(plans, snowballFirstPayoffLead)}</p>
			</CardContent>
		</Card>
	);
}

function firstPayoffSentence(
	{ avalanche, snowball }: Record<PayoffStrategy, PayoffPlan>,
	lead: number | null,
): string {
	const snowballFirst = snowball.payoffOrder.at(0);
	const avalancheFirst = avalanche.payoffOrder.at(0);
	if (lead === null || !snowballFirst || !avalancheFirst) {
		const only = snowballFirst ? "snowball" : "avalanche";
		const first = snowballFirst ?? avalancheFirst;
		return first
			? `Only ${PAYOFF_STRATEGY_LABELS[only]} pays off a debt, the first in ${formatGoalMonth(first.payoffMonth)}.`
			: "Neither strategy pays off a debt within 50 years.";
	}
	if (lead === 0) {
		return `Both pay off their first debt in ${formatGoalMonth(snowballFirst.payoffMonth)}.`;
	}
	const months = Math.abs(lead) === 1 ? "month" : "months";
	return `Snowball pays off its first debt ${Math.abs(lead)} ${months} ${lead > 0 ? "sooner" : "later"} (${formatGoalMonth(snowballFirst.payoffMonth)} against ${formatGoalMonth(avalancheFirst.payoffMonth)}).`;
}

/** Numbered badges in the order debts are paid off, then any that never are. */
function PayoffOrder({
	strategy,
	plan,
	debts,
}: {
	strategy: RolloverStrategy;
	plan: PayoffPlan;
	debts: readonly ComparedDebt[];
}) {
	const label = PAYOFF_STRATEGY_LABELS[strategy];
	const nameOf = new Map(debts.map(({ id, name }) => [id, name]));
	const unpaid = debts.filter(({ id }) =>
		plan.payoffOrder.every(({ debtId }) => debtId !== id),
	);
	return (
		<div className="space-y-2">
			<p className="font-medium">{label}</p>
			<ol aria-label={`${label} payoff order`} className="space-y-1.5">
				{plan.payoffOrder.map(({ debtId, payoffMonth }, index) => (
					<li key={debtId} className="flex items-center gap-2">
						<span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
							{index + 1}
						</span>
						<span className="min-w-0 flex-1 truncate">
							{nameOf.get(debtId)}
						</span>
						<span className="shrink-0 tabular-nums">
							{formatGoalMonth(payoffMonth)}
						</span>
					</li>
				))}
				{unpaid.map(({ id, name }) => (
					<li key={id} className="flex items-center gap-2">
						<span
							aria-hidden="true"
							className="size-5 shrink-0 rounded-full border border-dashed"
						/>
						<span className="min-w-0 flex-1 truncate">{name}</span>
						<span className="shrink-0 text-muted-foreground">Not paid off</span>
					</li>
				))}
			</ol>
		</div>
	);
}

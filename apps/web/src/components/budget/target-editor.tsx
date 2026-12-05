import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { TargetProgress, TargetSpec } from "@/lib/contracts/budget";
import {
	CATEGORY_TARGET_ROLLOVER_BEHAVIORS,
	DAY_OF_WEEK_LABELS,
	isValidDay,
	TARGET_CADENCE_LABELS,
	TARGET_ROLLOVER_BEHAVIOR_LABELS,
} from "@/lib/contracts/common";
import {
	type MonthlyTargetInput,
	monthlyTargetInput,
	type WeeklyTargetInput,
	weeklyTargetInput,
} from "@/lib/contracts/planning";
import { formatCurrency, formatMinorForInput } from "@/lib/currency";
import {
	useDeleteTarget,
	useSetTargetSnooze,
	useUpsertTarget,
} from "@/lib/hooks/use-targets";
import { evaluateMinorExpression } from "@/lib/math-expression";
import { targetDefinitionFromInput } from "@/lib/planning/target-definition";
import { computeTargetProgress } from "@/lib/planning/target-progress";
import { formatMonth } from "./month-navigator";
import {
	WeeklyTargetPreview,
	WeeklyTargetWeekdayField,
} from "./weekly-target-fields";

type EditableTargetInput = MonthlyTargetInput | WeeklyTargetInput;
type TargetFunding = Omit<
	Parameters<typeof computeTargetProgress>[0],
	"target"
>;

export function TargetEditor({
	budgetId,
	categoryId,
	target,
	progress,
	targetSnoozed,
	canSnooze,
	cardPayment,
	funding,
	currency,
	readOnly,
	onError,
}: {
	budgetId: string;
	categoryId: string;
	target: TargetSpec | null;
	progress: TargetProgress | null;
	targetSnoozed: boolean;
	canSnooze: boolean;
	cardPayment: boolean;
	funding: TargetFunding;
	currency: string;
	readOnly: boolean;
	onError: (error: Error) => void;
}) {
	const upsertTarget = useUpsertTarget(budgetId);
	const deleteTarget = useDeleteTarget(budgetId);
	const setSnooze = useSetTargetSnooze(budgetId);
	const pending =
		upsertTarget.isPending || deleteTarget.isPending || setSnooze.isPending;
	const { month } = funding;
	const monthLabel = formatMonth(month, false);
	const removeButton = target && !readOnly && (
		<Button
			type="button"
			size="sm"
			variant="ghost"
			disabled={pending}
			onClick={() => void deleteTarget.mutateAsync(categoryId).catch(onError)}
		>
			Delete Target
		</Button>
	);
	const editable =
		!target ||
		((target.cadence === "monthly" || target.cadence === "weekly") &&
			target.rolloverBehavior !== "cc_payoff_by_date");
	const behavior = target?.rolloverBehavior;
	const payoffDate =
		behavior === "cc_payoff_by_date" ? target?.targetDate : null;

	return (
		<section className="space-y-2">
			<h4 className="font-medium">Target</h4>
			{payoffDate && progress ? (
				<p className="text-xs text-muted-foreground">
					This month’s payoff requirement:{" "}
					{formatCurrency(progress.baseline, currency)}
				</p>
			) : null}
			{cardPayment && !readOnly ? (
				<CardPayoffForm
					key={payoffDate ?? "new-payoff"}
					initialDate={payoffDate ?? ""}
					replaceTarget={target !== null && behavior !== "cc_payoff_by_date"}
					pending={pending}
					onSave={(targetDate) =>
						void upsertTarget
							.mutateAsync({
								categoryId,
								cadence: "custom",
								rolloverBehavior: "cc_payoff_by_date",
								targetDate,
							})
							.catch(onError)
					}
				>
					{removeButton}
				</CardPayoffForm>
			) : !readOnly && editable ? (
				<TargetForm
					key={JSON.stringify([
						currency,
						target?.cadence,
						target?.amount,
						target?.dayOfMonth,
						target?.dayOfWeek,
						behavior,
					])}
					initialCadence={target?.cadence === "weekly" ? "weekly" : "monthly"}
					initialAmount={target?.amount}
					initialDayOfMonth={target?.dayOfMonth}
					initialDayOfWeek={target?.dayOfWeek}
					initialBehavior={
						behavior === "cc_payoff_by_date" ? undefined : behavior
					}
					funding={funding}
					targetSnoozed={targetSnoozed}
					currency={currency}
					pending={pending}
					onSave={(input) =>
						void upsertTarget
							.mutateAsync({ categoryId, ...input })
							.catch(onError)
					}
				>
					{removeButton}
				</TargetForm>
			) : target ? (
				<>
					<div className="space-y-1 text-xs text-muted-foreground">
						<p>
							{target.legacyType === "balance_by_date"
								? "Balance by Date"
								: target.legacyType === "debt_payoff"
									? "Debt Payoff"
									: behavior === "cc_payoff_by_date"
										? TARGET_ROLLOVER_BEHAVIOR_LABELS.cc_payoff_by_date
										: `${TARGET_CADENCE_LABELS[target.cadence]} · ${TARGET_ROLLOVER_BEHAVIOR_LABELS[target.rolloverBehavior]}`}
						</p>
						{behavior === "cc_payoff_by_date" ? null : (
							<p>{formatCurrency(target.amount, currency)}</p>
						)}
						{target.cadence === "weekly" &&
						target.dayOfWeek !== null &&
						progress ? (
							<>
								<p>{DAY_OF_WEEK_LABELS[target.dayOfWeek]}</p>
								<WeeklyTargetPreview
									month={funding.month}
									dayOfWeek={target.dayOfWeek}
									progress={progress}
									targetSnoozed={targetSnoozed}
									currency={currency}
								/>
							</>
						) : progress ? (
							<>
								{progress.dueDate && (
									<p>
										Due{" "}
										<time dateTime={progress.dueDate}>{progress.dueDate}</time>
									</p>
								)}
								{!targetSnoozed && (
									<p>
										{formatCurrency(progress.shortfall, currency)} still needed
									</p>
								)}
							</>
						) : null}
					</div>
					{removeButton}
				</>
			) : (
				<p className="text-xs text-muted-foreground">No Target</p>
			)}
			{targetSnoozed && (
				<p className="text-xs text-muted-foreground" role="status">
					Target snoozed for {monthLabel}.
				</p>
			)}
			{target && canSnooze && !readOnly && (
				<Button
					type="button"
					size="sm"
					variant="outline"
					disabled={pending}
					onClick={() =>
						void setSnooze
							.mutateAsync({ categoryId, month, snoozed: !targetSnoozed })
							.catch(onError)
					}
				>
					{targetSnoozed ? "Unsnooze" : `Snooze for ${monthLabel}`}
				</Button>
			)}
		</section>
	);
}

function CardPayoffForm({
	initialDate,
	replaceTarget,
	pending,
	onSave,
	children,
}: {
	initialDate: string;
	replaceTarget: boolean;
	pending: boolean;
	onSave: (targetDate: string) => void;
	children: React.ReactNode;
}) {
	const inputId = useId();
	const [date, setDate] = useState(initialDate);
	const canSave = !pending && date !== initialDate && isValidDay(date);
	return (
		<form
			className="space-y-2"
			onSubmit={(event) => {
				event.preventDefault();
				if (canSave) onSave(date);
			}}
		>
			<p className="text-xs text-muted-foreground">
				{TARGET_ROLLOVER_BEHAVIOR_LABELS.cc_payoff_by_date}
			</p>
			<label
				className="block space-y-1 text-xs text-muted-foreground"
				htmlFor={inputId}
			>
				<span>Payoff date</span>
				<Input
					id={inputId}
					type="date"
					value={date}
					className="text-foreground"
					disabled={pending}
					onChange={(event) => setDate(event.target.value)}
				/>
			</label>
			<div className="flex flex-wrap gap-2">
				<Button type="submit" size="sm" variant="outline" disabled={!canSave}>
					{replaceTarget
						? "Replace Target"
						: initialDate
							? "Save Target"
							: "Create Target"}
				</Button>
				{children}
			</div>
		</form>
	);
}

function TargetForm({
	initialCadence,
	initialAmount,
	initialDayOfMonth,
	initialDayOfWeek,
	initialBehavior = "set_aside",
	funding,
	targetSnoozed,
	currency,
	pending,
	onSave,
	children,
}: {
	initialCadence: EditableTargetInput["cadence"];
	initialAmount: number | undefined;
	initialDayOfMonth: number | null | undefined;
	initialDayOfWeek: number | null | undefined;
	initialBehavior?: EditableTargetInput["rolloverBehavior"];
	funding: TargetFunding;
	targetSnoozed: boolean;
	currency: string;
	pending: boolean;
	onSave: (input: EditableTargetInput) => void;
	children: React.ReactNode;
}) {
	const inputId = useId();
	const [cadence, setCadence] = useState(initialCadence);
	const [amount, setAmount] = useState(() =>
		initialAmount === undefined
			? ""
			: formatMinorForInput(initialAmount, currency),
	);
	const [dayOfMonth, setDayOfMonth] = useState(
		initialDayOfMonth?.toString() ?? "",
	);
	const [dayOfWeek, setDayOfWeek] = useState(initialDayOfWeek ?? 1);
	const [rolloverBehavior, setRolloverBehavior] = useState(initialBehavior);
	const amountMinor = evaluateMinorExpression(amount, currency);
	const draft = { cadence, rolloverBehavior, amount: amountMinor };
	const parsed =
		cadence === "weekly"
			? weeklyTargetInput.safeParse({ ...draft, dayOfWeek })
			: monthlyTargetInput.safeParse({
					...draft,
					dayOfMonth: dayOfMonth === "" ? null : Number(dayOfMonth),
				});
	const weeklyProgress =
		parsed.success && parsed.data.cadence === "weekly"
			? computeTargetProgress({
					...funding,
					target: targetDefinitionFromInput(parsed.data),
				})
			: null;

	return (
		<form
			className="space-y-2"
			onSubmit={(event) => {
				event.preventDefault();
				if (!pending && parsed.success) onSave(parsed.data);
			}}
		>
			<label
				className="block space-y-1 text-xs text-muted-foreground"
				htmlFor={`${inputId}-cadence`}
			>
				<span>Target cadence</span>
				<select
					id={`${inputId}-cadence`}
					className="h-8 w-full rounded-lg border border-input bg-background px-2 text-sm text-foreground"
					value={cadence}
					disabled={pending}
					onChange={(event) =>
						setCadence(event.target.value as EditableTargetInput["cadence"])
					}
				>
					<option value="monthly">{TARGET_CADENCE_LABELS.monthly}</option>
					<option value="weekly">{TARGET_CADENCE_LABELS.weekly}</option>
				</select>
			</label>
			<label
				className="block space-y-1 text-xs text-muted-foreground"
				htmlFor={`${inputId}-rollover-behavior`}
			>
				<span>Rollover behavior</span>
				<select
					id={`${inputId}-rollover-behavior`}
					className="h-8 w-full rounded-lg border border-input bg-background px-2 text-sm text-foreground"
					value={rolloverBehavior}
					disabled={pending}
					onChange={(event) =>
						setRolloverBehavior(
							event.target.value as EditableTargetInput["rolloverBehavior"],
						)
					}
				>
					{CATEGORY_TARGET_ROLLOVER_BEHAVIORS.map((value) => (
						<option key={value} value={value}>
							{TARGET_ROLLOVER_BEHAVIOR_LABELS[value]}
						</option>
					))}
				</select>
			</label>
			<label
				className="block space-y-1 text-xs text-muted-foreground"
				htmlFor={`${inputId}-amount`}
			>
				<span>Target amount ({currency})</span>
				<Input
					id={`${inputId}-amount`}
					className="text-foreground"
					value={amount}
					disabled={pending}
					onChange={(event) => setAmount(event.target.value)}
				/>
			</label>
			{cadence === "weekly" ? (
				<WeeklyTargetWeekdayField
					id={`${inputId}-day-of-week`}
					dayOfWeek={dayOfWeek}
					disabled={pending}
					onChange={setDayOfWeek}
				/>
			) : (
				<label
					className="block space-y-1 text-xs text-muted-foreground"
					htmlFor={`${inputId}-day-of-month`}
				>
					<span>Monthly due day (optional)</span>
					<Input
						id={`${inputId}-day-of-month`}
						type="number"
						min={1}
						max={31}
						className="text-foreground"
						value={dayOfMonth}
						disabled={pending}
						onChange={(event) => setDayOfMonth(event.target.value)}
					/>
				</label>
			)}
			{weeklyProgress && (
				<WeeklyTargetPreview
					month={funding.month}
					dayOfWeek={dayOfWeek}
					progress={weeklyProgress}
					targetSnoozed={targetSnoozed}
					currency={currency}
				/>
			)}
			<div className="flex flex-wrap gap-2">
				<Button
					type="submit"
					size="sm"
					variant="outline"
					disabled={!parsed.success || pending}
				>
					{initialAmount === undefined ? "Create Target" : "Save Target"}
				</Button>
				{children}
			</div>
		</form>
	);
}

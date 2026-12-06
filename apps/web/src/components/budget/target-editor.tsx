import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { TargetProgress, TargetSpec } from "@/lib/contracts/budget";
import {
	CATEGORY_TARGET_ROLLOVER_BEHAVIORS,
	DAY_OF_WEEK_LABELS,
	isValidDay,
	TARGET_CADENCE_LABELS,
	TARGET_CADENCES,
	TARGET_ROLLOVER_BEHAVIOR_LABELS,
} from "@/lib/contracts/common";
import {
	type DatedTargetInput,
	type MonthlyTargetInput,
	upsertTargetInput,
	type WeeklyTargetInput,
} from "@/lib/contracts/planning";
import { formatMinorForInput } from "@/lib/currency";
import { useAmountEditsLocked, useFormatAmount } from "@/lib/hide-amounts";
import {
	useDeleteTarget,
	useSetTargetSnooze,
	useUpsertTarget,
} from "@/lib/hooks/use-targets";
import { evaluateMinorExpression } from "@/lib/math-expression";
import { isNativeDatedTarget } from "@/lib/planning/dated-target-cycle";
import { targetDefinitionFromInput } from "@/lib/planning/target-definition";
import { computeTargetProgress } from "@/lib/planning/target-progress";
import {
	type DatedTargetDraft,
	DatedTargetFields,
	parseDatedTargetDraft,
} from "./dated-target-fields";
import { formatMonth } from "./month-navigator";
import {
	WeeklyTargetPreview,
	WeeklyTargetWeekdayField,
} from "./weekly-target-fields";

type EditableTargetInput =
	| MonthlyTargetInput
	| WeeklyTargetInput
	| DatedTargetInput;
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
	const formatAmount = useFormatAmount();
	const upsertTarget = useUpsertTarget(budgetId);
	const deleteTarget = useDeleteTarget(budgetId);
	const setSnooze = useSetTargetSnooze(budgetId);
	const pending =
		upsertTarget.isPending || deleteTarget.isPending || setSnooze.isPending;
	const { month } = funding;
	const monthLabel = formatMonth(month, false);
	const amountLocked = useAmountEditsLocked(readOnly);
	const removeButton = target && !amountLocked && (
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
	const dated = target !== null && isNativeDatedTarget(target);
	const editable =
		!target ||
		target.cadence === "monthly" ||
		target.cadence === "weekly" ||
		dated;
	const behavior = target?.rolloverBehavior;
	const payoffDate =
		behavior === "cc_payoff_by_date" ? target?.targetDate : null;

	return (
		<section className="space-y-2">
			<h4 className="font-medium">Target</h4>
			{payoffDate && progress ? (
				<p className="text-xs text-muted-foreground">
					This month’s payoff requirement:{" "}
					{formatAmount(progress.baseline, currency)}
				</p>
			) : null}
			{cardPayment && !amountLocked ? (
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
			) : !amountLocked && editable && behavior !== "cc_payoff_by_date" ? (
				<TargetForm
					key={JSON.stringify([
						currency,
						target?.cadence,
						target?.amount,
						target?.dayOfMonth,
						target?.dayOfWeek,
						target?.targetDate,
						target?.startMonth,
						target?.intervalCount,
						target?.intervalUnit,
						behavior,
					])}
					target={target}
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
							<p>{formatAmount(target.amount, currency)}</p>
						)}
						{dated && target.cadence === "custom" && (
							<p>
								{target.intervalCount === null
									? "One-time"
									: `Repeats every ${target.intervalCount} ${target.intervalCount === 1 ? target.intervalUnit?.slice(0, -1) : target.intervalUnit}`}
							</p>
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
						) : !dated ? (
							<TargetFundingDetails
								dueDate={progress?.dueDate}
								progress={targetSnoozed ? null : progress}
								currency={currency}
							/>
						) : null}
					</div>
					{removeButton}
				</>
			) : (
				<p className="text-xs text-muted-foreground">No Target</p>
			)}
			{dated && (
				<div className="space-y-1 text-xs text-muted-foreground">
					<TargetFundingDetails
						dueDate={progress?.dueDate ?? target.targetDate}
						nextResetDate={target.nextResetDate}
						progress={targetSnoozed ? null : progress}
						currency={currency}
					/>
				</div>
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

function TargetFundingDetails({
	dueDate,
	nextResetDate,
	progress,
	currency,
}: {
	dueDate?: string | null;
	nextResetDate?: string | null;
	progress: TargetProgress | null;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	return (
		<>
			{dueDate && (
				<p>
					Due <time dateTime={dueDate}>{dueDate}</time>
				</p>
			)}
			{nextResetDate && (
				<p>
					Next reset <time dateTime={nextResetDate}>{nextResetDate}</time>
				</p>
			)}
			{progress && (
				<p>{formatAmount(progress.shortfall, currency)} still needed</p>
			)}
		</>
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
	target,
	funding,
	targetSnoozed,
	currency,
	pending,
	onSave,
	children,
}: {
	target: TargetSpec | null;
	funding: TargetFunding;
	targetSnoozed: boolean;
	currency: string;
	pending: boolean;
	onSave: (input: EditableTargetInput) => void;
	children: React.ReactNode;
}) {
	const inputId = useId();
	const [cadence, setCadence] = useState<EditableTargetInput["cadence"]>(
		target?.cadence ?? "monthly",
	);
	const [amount, setAmount] = useState(() =>
		target ? formatMinorForInput(target.amount, currency) : "",
	);
	const [dayOfMonth, setDayOfMonth] = useState(
		target?.dayOfMonth?.toString() ?? "",
	);
	const [dayOfWeek, setDayOfWeek] = useState(target?.dayOfWeek ?? 1);
	const [rolloverBehavior, setRolloverBehavior] = useState<
		EditableTargetInput["rolloverBehavior"]
	>(
		!target || target.rolloverBehavior === "cc_payoff_by_date"
			? "set_aside"
			: target.rolloverBehavior,
	);
	const [datedDraft, setDatedDraft] = useState<DatedTargetDraft>(() => ({
		targetDate: target?.targetDate ?? "",
		repeats: target?.intervalCount != null,
		intervalCount: target?.intervalCount?.toString() ?? "1",
		intervalUnit: target?.intervalUnit ?? "months",
	}));
	const startMonth = target?.startMonth ?? funding.month;
	const schedule =
		cadence === "weekly"
			? { dayOfWeek }
			: cadence === "monthly"
				? { dayOfMonth: dayOfMonth === "" ? null : Number(dayOfMonth) }
				: parseDatedTargetDraft(cadence, datedDraft, startMonth);
	const parsed = upsertTargetInput.safeParse({
		cadence,
		rolloverBehavior,
		amount: evaluateMinorExpression(amount, currency),
		...schedule,
	});
	const input =
		parsed.success &&
		"cadence" in parsed.data &&
		parsed.data.rolloverBehavior !== "cc_payoff_by_date"
			? parsed.data
			: null;
	const weeklyProgress =
		input?.cadence === "weekly"
			? computeTargetProgress({
					...funding,
					target: targetDefinitionFromInput(input),
				})
			: null;

	return (
		<form
			className="space-y-2"
			onSubmit={(event) => {
				event.preventDefault();
				if (!pending && input) onSave(input);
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
					{TARGET_CADENCES.map((value) => (
						<option key={value} value={value}>
							{TARGET_CADENCE_LABELS[value]}
						</option>
					))}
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
			) : cadence === "monthly" ? (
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
			) : (
				<DatedTargetFields
					cadence={cadence}
					draft={datedDraft}
					onChange={setDatedDraft}
					startMonth={startMonth}
					pending={pending}
				/>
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
					disabled={!input || pending}
				>
					{target ? "Save Target" : "Create Target"}
				</Button>
				{children}
			</div>
		</form>
	);
}

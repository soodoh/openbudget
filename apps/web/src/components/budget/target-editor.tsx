import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { TargetProgress, TargetSpec } from "@/lib/contracts/budget";
import {
	isValidDayOfMonth,
	MONTHLY_TARGET_ROLLOVER_BEHAVIORS,
	type Month,
	TARGET_CADENCE_LABELS,
	TARGET_ROLLOVER_BEHAVIOR_LABELS,
} from "@/lib/contracts/common";
import type {
	DatedTargetInput,
	MonthlyTargetInput,
} from "@/lib/contracts/planning";
import { formatCurrency, formatMinorForInput } from "@/lib/currency";
import { useDeleteTarget, useUpsertTarget } from "@/lib/hooks/use-targets";
import { evaluateMinorExpression } from "@/lib/math-expression";
import { isNativeDatedTarget } from "@/lib/planning/dated-target-cycle";
import {
	type DatedTargetDraft,
	DatedTargetFields,
	parseDatedTargetDraft,
} from "./dated-target-fields";

type EditableTargetInput = MonthlyTargetInput | DatedTargetInput;
const editableCadences = [
	"monthly",
	"yearly",
	"custom",
] as const satisfies readonly EditableTargetInput["cadence"][];

export function TargetEditor({
	budgetId,
	categoryId,
	target,
	progress,
	month,
	currency,
	readOnly,
	onError,
}: {
	budgetId: string;
	categoryId: string;
	target: TargetSpec | null;
	progress: TargetProgress | null;
	month: Month;
	currency: string;
	readOnly: boolean;
	onError: (error: Error) => void;
}) {
	const upsertTarget = useUpsertTarget(budgetId);
	const deleteTarget = useDeleteTarget(budgetId);
	const pending = upsertTarget.isPending || deleteTarget.isPending;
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
	const dated = target !== null && isNativeDatedTarget(target);
	const editableCadence = !target || target.cadence === "monthly" || dated;
	const behavior = target?.rolloverBehavior;
	const editable =
		!readOnly && editableCadence && behavior !== "cc_payoff_by_date";

	return (
		<section className="space-y-2">
			<h4 className="font-medium">Target</h4>
			{editable ? (
				<TargetForm
					key={JSON.stringify([
						currency,
						target?.cadence,
						target?.amount,
						target?.dayOfMonth,
						target?.targetDate,
						target?.startMonth,
						target?.intervalCount,
						target?.intervalUnit,
						behavior,
					])}
					target={target}
					month={month}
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
									: `${TARGET_CADENCE_LABELS[target.cadence]} · ${TARGET_ROLLOVER_BEHAVIOR_LABELS[target.rolloverBehavior]}`}
						</p>
						<p>{formatCurrency(target.amount, currency)}</p>
						{dated && target.cadence === "custom" && (
							<p>
								{target.intervalCount === null
									? "One-time"
									: `Repeats every ${target.intervalCount} ${target.intervalCount === 1 ? target.intervalUnit?.slice(0, -1) : target.intervalUnit}`}
							</p>
						)}
						{!dated && (
							<TargetFundingDetails
								dueDate={progress?.dueDate}
								progress={progress}
								currency={currency}
							/>
						)}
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
						progress={progress}
						currency={currency}
					/>
				</div>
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
				<p>{formatCurrency(progress.shortfall, currency)} still needed</p>
			)}
		</>
	);
}

function TargetForm({
	target,
	month,
	currency,
	pending,
	onSave,
	children,
}: {
	target: TargetSpec | null;
	month: Month;
	currency: string;
	pending: boolean;
	onSave: (input: EditableTargetInput) => void;
	children: React.ReactNode;
}) {
	const inputId = useId();
	const [cadence, setCadence] = useState<EditableTargetInput["cadence"]>(
		target?.cadence === "yearly" || target?.cadence === "custom"
			? target.cadence
			: "monthly",
	);
	const [amount, setAmount] = useState(() =>
		target ? formatMinorForInput(target.amount, currency) : "",
	);
	const [dayOfMonth, setDayOfMonth] = useState(
		target?.dayOfMonth?.toString() ?? "",
	);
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
	const startMonth = target?.startMonth ?? month;
	const amountMinor = evaluateMinorExpression(amount, currency);
	const dueDay = dayOfMonth === "" ? null : Number(dayOfMonth);
	const datedSchedule =
		cadence === "monthly"
			? null
			: parseDatedTargetDraft(cadence, datedDraft, startMonth);
	const invalid =
		amountMinor === null ||
		amountMinor < 0 ||
		(cadence === "monthly"
			? dueDay !== null && !isValidDayOfMonth(dueDay)
			: !datedSchedule);

	return (
		<form
			className="space-y-2"
			onSubmit={(event) => {
				event.preventDefault();
				if (pending || invalid || amountMinor === null) return;
				const funding = { rolloverBehavior, amount: amountMinor };
				if (cadence === "monthly")
					onSave({ cadence, ...funding, dayOfMonth: dueDay });
				else if (datedSchedule)
					onSave({ cadence, ...funding, ...datedSchedule });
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
					{editableCadences.map((value) => (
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
							event.target.value as MonthlyTargetInput["rolloverBehavior"],
						)
					}
				>
					{MONTHLY_TARGET_ROLLOVER_BEHAVIORS.map((value) => (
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
			{cadence === "monthly" ? (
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
			<div className="flex flex-wrap gap-2">
				<Button
					type="submit"
					size="sm"
					variant="outline"
					disabled={invalid || pending}
				>
					{target ? "Save Target" : "Create Target"}
				</Button>
				{children}
			</div>
		</form>
	);
}

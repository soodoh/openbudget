import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { TargetProgress, TargetSpec } from "@/lib/contracts/budget";
import {
	isValidDay,
	isValidDayOfMonth,
	MONTHLY_TARGET_ROLLOVER_BEHAVIORS,
	TARGET_CADENCE_LABELS,
	TARGET_ROLLOVER_BEHAVIOR_LABELS,
} from "@/lib/contracts/common";
import type { MonthlyTargetInput } from "@/lib/contracts/planning";
import { formatCurrency, formatMinorForInput } from "@/lib/currency";
import { useDeleteTarget, useUpsertTarget } from "@/lib/hooks/use-targets";
import { evaluateMinorExpression } from "@/lib/math-expression";

export function TargetEditor({
	budgetId,
	categoryId,
	target,
	progress,
	cardPayment,
	currency,
	readOnly,
	onError,
}: {
	budgetId: string;
	categoryId: string;
	target: TargetSpec | null;
	progress: TargetProgress | null;
	cardPayment: boolean;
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
	const monthly =
		!target ||
		(target.cadence === "monthly" &&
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
			) : !readOnly && monthly ? (
				<MonthlyTargetForm
					key={JSON.stringify([
						currency,
						target?.amount,
						target?.dayOfMonth,
						behavior,
					])}
					initialAmount={target?.amount}
					initialDayOfMonth={target?.dayOfMonth}
					initialBehavior={
						behavior === "cc_payoff_by_date" ? undefined : behavior
					}
					currency={currency}
					pending={pending}
					onSave={(input) =>
						void upsertTarget
							.mutateAsync({ categoryId, ...input })
							.catch(onError)
					}
				>
					{removeButton}
				</MonthlyTargetForm>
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
						{progress?.dueDate && (
							<p>
								Due <time dateTime={progress.dueDate}>{progress.dueDate}</time>
							</p>
						)}
						{progress && (
							<p>{formatCurrency(progress.shortfall, currency)} still needed</p>
						)}
					</div>
					{removeButton}
				</>
			) : (
				<p className="text-xs text-muted-foreground">No Target</p>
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

function MonthlyTargetForm({
	initialAmount,
	initialDayOfMonth,
	initialBehavior = "set_aside",
	currency,
	pending,
	onSave,
	children,
}: {
	initialAmount: number | undefined;
	initialDayOfMonth: number | null | undefined;
	initialBehavior?: MonthlyTargetInput["rolloverBehavior"];
	currency: string;
	pending: boolean;
	onSave: (input: MonthlyTargetInput) => void;
	children: React.ReactNode;
}) {
	const inputId = useId();
	const [amount, setAmount] = useState(() =>
		initialAmount === undefined
			? ""
			: formatMinorForInput(initialAmount, currency),
	);
	const [dayOfMonth, setDayOfMonth] = useState(
		initialDayOfMonth?.toString() ?? "",
	);
	const [rolloverBehavior, setRolloverBehavior] = useState(initialBehavior);
	const amountMinor = evaluateMinorExpression(amount, currency);
	const dueDay = dayOfMonth === "" ? null : Number(dayOfMonth);
	const invalid =
		amountMinor === null ||
		amountMinor < 0 ||
		(dueDay !== null && !isValidDayOfMonth(dueDay));

	return (
		<form
			className="space-y-2"
			onSubmit={(event) => {
				event.preventDefault();
				if (!pending && !invalid && amountMinor !== null) {
					onSave({
						cadence: "monthly",
						rolloverBehavior,
						amount: amountMinor,
						dayOfMonth: dueDay,
					});
				}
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
					disabled={pending}
				>
					<option value="monthly">{TARGET_CADENCE_LABELS.monthly}</option>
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
			<div className="flex flex-wrap gap-2">
				<Button
					type="submit"
					size="sm"
					variant="outline"
					disabled={invalid || pending}
				>
					{initialAmount === undefined ? "Create Target" : "Save Target"}
				</Button>
				{children}
			</div>
		</form>
	);
}

import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { TargetSpec } from "@/lib/contracts/budget";
import { isValidDay, type TargetType } from "@/lib/contracts/common";
import { formatMinorForInput } from "@/lib/currency";
import { useDeleteTarget, useUpsertTarget } from "@/lib/hooks/use-targets";
import { evaluateMinorExpression } from "@/lib/math-expression";

const targetTypeLabels = {
	monthly_funding: "Monthly Funding",
	refill_up_to: "Refill Up To",
	balance: "Balance",
	balance_by_date: "Balance by Date",
	debt_payoff: "Debt Payoff",
} satisfies Record<TargetType, string>;

function draftForTarget(target: TargetSpec | null, currency: string) {
	return {
		type: target?.type ?? "monthly_funding",
		amount: target ? formatMinorForInput(target.amount, currency) : "",
		date: target?.targetDate ?? "",
		contribution:
			target?.monthlyContribution == null
				? ""
				: formatMinorForInput(target.monthlyContribution, currency),
	};
}

export function TargetEditor({
	budgetId,
	categoryId,
	target,
	currency,
	onError,
}: {
	budgetId: string;
	categoryId: string;
	target: TargetSpec | null;
	currency: string;
	onError: (error: Error) => void;
}) {
	const inputId = useId();
	const [draft, setDraft] = useState(() => draftForTarget(target, currency));
	const upsertTarget = useUpsertTarget(budgetId);
	const deleteTarget = useDeleteTarget(budgetId);
	const pending = upsertTarget.isPending || deleteTarget.isPending;
	useEffect(() => {
		setDraft(draftForTarget(target, currency));
	}, [target, currency]);

	const amount = evaluateMinorExpression(draft.amount, currency);
	const hasDate =
		draft.type === "balance_by_date" || draft.type === "debt_payoff";
	const hasContribution = draft.type === "debt_payoff" && !draft.date;
	const monthlyContribution =
		hasContribution && draft.contribution
			? evaluateMinorExpression(draft.contribution, currency)
			: null;
	const invalid =
		amount === null ||
		amount < 0 ||
		(hasDate && !!draft.date && !isValidDay(draft.date)) ||
		(draft.type === "balance_by_date" && !draft.date) ||
		(hasContribution &&
			!!draft.contribution &&
			(monthlyContribution === null || monthlyContribution < 0));

	return (
		<form
			className="space-y-2"
			onSubmit={(event) => {
				event.preventDefault();
				if (pending || invalid || amount === null) return;
				void upsertTarget
					.mutateAsync({
						categoryId,
						type: draft.type,
						amount,
						targetDate: hasDate && draft.date ? draft.date : null,
						monthlyContribution,
					})
					.catch(onError);
			}}
		>
			<h4 className="font-medium">Target</h4>
			<div className="space-y-1 text-xs text-muted-foreground">
				<label htmlFor={`${inputId}-type`}>Target type</label>
				<select
					id={`${inputId}-type`}
					className="h-8 w-full rounded-lg border border-input bg-background px-2 text-sm text-foreground"
					value={draft.type}
					disabled={pending}
					onChange={(event) =>
						setDraft({ ...draft, type: event.target.value as TargetType })
					}
				>
					{Object.entries(targetTypeLabels).map(([value, label]) => (
						<option key={value} value={value}>
							{label}
						</option>
					))}
				</select>
			</div>
			<label
				htmlFor={`${inputId}-amount`}
				className="block space-y-1 text-xs text-muted-foreground"
			>
				<span>Target amount ({currency})</span>
				<Input
					id={`${inputId}-amount`}
					className="text-foreground"
					value={draft.amount}
					disabled={pending}
					onChange={(event) =>
						setDraft({ ...draft, amount: event.target.value })
					}
				/>
			</label>
			{hasDate && (
				<label
					htmlFor={`${inputId}-date`}
					className="block space-y-1 text-xs text-muted-foreground"
				>
					<span>
						Target date{draft.type === "debt_payoff" ? " (optional)" : ""}
					</span>
					<Input
						id={`${inputId}-date`}
						type="date"
						className="text-foreground"
						value={draft.date}
						disabled={pending}
						onChange={(event) =>
							setDraft({ ...draft, date: event.target.value })
						}
					/>
				</label>
			)}
			{hasContribution && (
				<label
					htmlFor={`${inputId}-contribution`}
					className="block space-y-1 text-xs text-muted-foreground"
				>
					<span>Monthly contribution (optional)</span>
					<Input
						id={`${inputId}-contribution`}
						className="text-foreground"
						value={draft.contribution}
						disabled={pending}
						onChange={(event) =>
							setDraft({ ...draft, contribution: event.target.value })
						}
					/>
				</label>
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
				{target && (
					<Button
						type="button"
						size="sm"
						variant="ghost"
						disabled={pending}
						onClick={() => {
							void deleteTarget.mutateAsync(categoryId).catch(onError);
						}}
					>
						Delete Target
					</Button>
				)}
			</div>
		</form>
	);
}

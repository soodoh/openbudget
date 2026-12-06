import { useId, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { TargetsSummary } from "@/lib/contracts/budget";
import type { Minor } from "@/lib/contracts/common";
import { formatMinorForInput } from "@/lib/currency";
import { useFormatAmount, useHideAmounts } from "@/lib/hide-amounts";
import { useUpdateBudget } from "@/lib/hooks/use-budgets";
import { evaluateMinorExpression } from "@/lib/math-expression";

export function TargetsSummaryCard({
	budgetId,
	summary,
	currency,
	readOnly,
	onError,
}: {
	budgetId: string;
	summary: TargetsSummary;
	currency: string;
	readOnly: boolean;
	onError: (error: Error) => void;
}) {
	const {
		currentMonthTotal,
		snoozedCount,
		snoozedSubtotal,
		nextMonthTotal,
		referenceMonthlyIncome,
		incomeDelta,
	} = summary;
	const headingId = useId();
	const [draft, setDraft] = useState<string | null>(null);
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	const update = useUpdateBudget(budgetId);
	if (readOnly && draft !== null) setDraft(null);
	const amount =
		draft === null ? null : evaluateMinorExpression(draft, currency);

	async function save(income: Minor | null) {
		try {
			await update.mutateAsync({ referenceMonthlyIncome: income });
			setDraft(null);
		} catch (error) {
			onError(error instanceof Error ? error : new Error(String(error)));
		}
	}

	return (
		<section
			aria-labelledby={headingId}
			className="space-y-3 rounded-lg border p-3"
		>
			<h4 id={headingId} className="font-semibold">
				Targets Summary
			</h4>
			<dl className="space-y-2">
				<div className="flex flex-wrap justify-between gap-x-2">
					<dt>This Month’s Targets</dt>
					<dd className="font-medium tabular-nums">
						{formatAmount(currentMonthTotal, currency)}
					</dd>
				</div>
				{snoozedCount > 0 ? (
					<div className="flex flex-wrap justify-between gap-x-2 text-xs text-muted-foreground">
						<dt>
							{snoozedCount} snoozed {snoozedCount === 1 ? "Target" : "Targets"}
						</dt>
						<dd className="tabular-nums">
							{formatAmount(snoozedSubtotal, currency)}
						</dd>
					</div>
				) : null}
				<div className="flex flex-wrap justify-between gap-x-2">
					<dt>Reference Monthly Income</dt>
					<dd className="font-medium tabular-nums">
						{referenceMonthlyIncome === null
							? "Not set"
							: formatAmount(referenceMonthlyIncome, currency)}
					</dd>
				</div>
			</dl>
			{incomeDelta === null ? null : (
				<Badge
					variant={
						!hideAmounts && incomeDelta < 0 ? "destructive" : "secondary"
					}
				>
					{hideAmounts
						? `Income vs. Targets: ${formatAmount(incomeDelta, currency)}`
						: incomeDelta === 0
							? "Matches This Month’s Targets"
							: `${incomeDelta > 0 ? "Surplus" : "Shortfall"}: ${formatAmount(Math.abs(incomeDelta), currency)}`}
				</Badge>
			)}
			{readOnly ? null : draft === null ? (
				<div>
					<Button
						variant="outline"
						size="sm"
						onClick={() =>
							setDraft(
								referenceMonthlyIncome === null
									? ""
									: formatMinorForInput(referenceMonthlyIncome, currency),
							)
						}
					>
						{referenceMonthlyIncome === null ? "Set" : "Edit"} Reference Monthly
						Income
					</Button>
				</div>
			) : (
				<form
					className="space-y-2"
					onSubmit={(event) => {
						event.preventDefault();
						if (!update.isPending && amount !== null && amount >= 0)
							void save(amount);
					}}
				>
					<Input
						aria-label="Reference Monthly Income"
						inputMode="decimal"
						value={draft}
						onChange={(event) => setDraft(event.target.value)}
						disabled={update.isPending}
					/>
					<div className="flex flex-wrap gap-2">
						<Button
							type="submit"
							size="sm"
							disabled={update.isPending || amount === null || amount < 0}
						>
							Save Reference Monthly Income
						</Button>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={update.isPending}
							onClick={() => setDraft(null)}
						>
							Cancel
						</Button>
						{referenceMonthlyIncome === null ? null : (
							<Button
								type="button"
								variant="ghost"
								size="sm"
								disabled={update.isPending}
								onClick={() => void save(null)}
							>
								Clear Reference Monthly Income
							</Button>
						)}
					</div>
				</form>
			)}
			{nextMonthTotal !== null && nextMonthTotal > currentMonthTotal ? (
				<p className="rounded-md bg-amber-100 px-2 py-1 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-300">
					<strong>Next Month’s Targets</strong>{" "}
					<span>
						{formatAmount(nextMonthTotal, currency)} · higher than this month
					</span>
				</p>
			) : null}
		</section>
	);
}

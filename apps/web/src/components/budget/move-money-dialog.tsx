import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import type { GridData } from "@/lib/contracts/budget";
import { formatCurrency, formatMinorForInput } from "@/lib/currency";
import { useMoveMoney } from "@/lib/hooks/use-budget-grid";
import { evaluateMinorExpression } from "@/lib/math-expression";
import { BudgetError } from "./budget-error";

export interface MoveMoneyPreset {
	presetSource?: string | null;
	presetTarget?: string | null;
	presetAmount?: number;
	filterSource?: boolean;
}

interface MoveMoneyDialogProps extends MoveMoneyPreset {
	budgetId: string;
	month: string;
	gridData: GridData;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

const readyToAssignId = "__ready_to_assign__";
function endpointValue(preset: string | null | undefined) {
	return preset === null ? readyToAssignId : (preset ?? "");
}

function MoneyEndpoint({
	label,
	value,
	onChange,
	options,
	otherEndpoint,
	currency,
}: {
	label: string;
	value: string;
	onChange: (value: string) => void;
	options: { id: string; name: string; available: number }[];
	otherEndpoint: string;
	currency: string;
}) {
	return (
		<div className="space-y-1.5">
			<Label>{label}</Label>
			<Select
				value={value || null}
				onValueChange={(next) => onChange(next ?? "")}
			>
				<SelectTrigger aria-label={label} className="w-full">
					<SelectValue placeholder="Select Ready to Assign or a category">
						{options.find((option) => option.id === value)?.name}
					</SelectValue>
				</SelectTrigger>
				<SelectContent alignItemWithTrigger={false}>
					{options.map((option) => (
						<SelectItem
							key={option.id}
							value={option.id}
							disabled={option.id === otherEndpoint}
						>
							<span className="min-w-0 flex-1 truncate">{option.name}</span>
							<span className="tabular-nums text-muted-foreground">
								{formatCurrency(option.available, currency)}
							</span>
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		</div>
	);
}

export function MoveMoneyDialog({
	budgetId,
	month,
	gridData,
	open,
	onOpenChange,
	presetSource,
	presetTarget,
	presetAmount,
	filterSource,
}: MoveMoneyDialogProps) {
	const { currency } = gridData;
	const [fromId, setFromId] = useState(endpointValue(presetSource));
	const [toId, setToId] = useState(endpointValue(presetTarget));
	const [draft, setDraft] = useState("");
	const [error, setError] = useState<string | null>(null);
	const moveMoney = useMoveMoney(budgetId);

	useEffect(() => {
		if (!open) return;
		setFromId(endpointValue(presetSource));
		setToId(endpointValue(presetTarget));
		setDraft(
			presetAmount === undefined
				? ""
				: formatMinorForInput(presetAmount, currency),
		);
		setError(null);
	}, [open, presetSource, presetTarget, presetAmount, currency]);

	const endpoints = [
		{
			id: readyToAssignId,
			name: "Ready to Assign",
			available: gridData.readyToAssign,
		},
		...gridData.groups.flatMap((group) => group.categories),
	];
	const sources = filterSource
		? endpoints.filter((item) => item.available > 0)
		: endpoints;
	const amount = evaluateMinorExpression(draft, currency);
	const canMove =
		!!fromId &&
		!!toId &&
		fromId !== toId &&
		sources.some((item) => item.id === fromId) &&
		endpoints.some((item) => item.id === toId) &&
		amount !== null &&
		amount > 0 &&
		!moveMoney.isPending;

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!moveMoney.isPending) onOpenChange(next);
			}}
		>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Move Money</DialogTitle>
					<DialogDescription>
						Move available money between categories or Ready to Assign.
					</DialogDescription>
				</DialogHeader>
				{error && (
					<BudgetError message={error} onDismiss={() => setError(null)} />
				)}
				<form
					className="space-y-4"
					onSubmit={(event) => {
						event.preventDefault();
						if (!canMove || amount === null) return;
						setError(null);
						moveMoney.mutate(
							{
								fromCategoryId: fromId === readyToAssignId ? null : fromId,
								toCategoryId: toId === readyToAssignId ? null : toId,
								month,
								amount,
							},
							{
								onSuccess: () => onOpenChange(false),
								onError: (failure) => setError(failure.message),
							},
						);
					}}
				>
					<MoneyEndpoint
						label="From"
						value={fromId}
						onChange={setFromId}
						options={sources}
						otherEndpoint={toId}
						currency={currency}
					/>
					<MoneyEndpoint
						label="To"
						value={toId}
						onChange={setToId}
						options={endpoints}
						otherEndpoint={fromId}
						currency={currency}
					/>
					<div className="space-y-1.5">
						<Label htmlFor="move-amount">Amount ({currency})</Label>
						<Input
							id="move-amount"
							value={draft}
							onChange={(event) => setDraft(event.target.value)}
							placeholder={formatMinorForInput(0, currency)}
						/>
						{draft && (amount === null || amount <= 0) && (
							<p className="text-xs text-muted-foreground">
								Enter a positive amount or math expression.
							</p>
						)}
					</div>
					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							disabled={moveMoney.isPending}
							onClick={() => onOpenChange(false)}
						>
							Cancel
						</Button>
						<Button type="submit" disabled={!canMove}>
							{moveMoney.isPending ? "Moving…" : "Move"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

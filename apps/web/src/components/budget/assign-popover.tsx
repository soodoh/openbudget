import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { formatMinorForInput } from "@/lib/currency";
import { evaluateMinorExpression } from "@/lib/math-expression";

interface AssignPopoverProps {
	categoryId: string;
	currency: string;
	currentAssigned: number;
	pending: boolean;
	onAssign: (amount: number) => Promise<boolean>;
}

export function AssignPopover({
	categoryId,
	currency,
	currentAssigned,
	pending,
	onAssign,
}: AssignPopoverProps) {
	const inputId = useId();
	const [open, setOpen] = useState(false);
	const initialValue = formatMinorForInput(currentAssigned, currency);
	const [draft, setDraft] = useState({
		categoryId,
		currentAssigned,
		currency,
		value: initialValue,
	});
	const value =
		draft.categoryId === categoryId &&
		draft.currentAssigned === currentAssigned &&
		draft.currency === currency
			? draft.value
			: initialValue;
	function setValue(value: string) {
		setDraft({ categoryId, currentAssigned, currency, value });
	}
	const amount = evaluateMinorExpression(value, currency);

	return (
		<Popover
			open={open}
			onOpenChange={(next) => {
				if (next) setValue(initialValue);
				setOpen(next);
			}}
		>
			<PopoverTrigger
				render={
					<Button variant="outline" size="sm">
						Assign
					</Button>
				}
			/>
			<PopoverContent side="bottom" align="start">
				<form
					className="space-y-3"
					onSubmit={async (event) => {
						event.preventDefault();
						if (amount !== null && !pending && (await onAssign(amount)))
							setOpen(false);
					}}
				>
					<div className="space-y-1.5">
						<Label htmlFor={inputId}>Amount ({currency})</Label>
						<Input
							id={inputId}
							value={value}
							onChange={(event) => setValue(event.target.value)}
						/>
					</div>
					<p className="text-xs text-muted-foreground">
						{amount === null
							? "Enter a valid amount or math expression."
							: "Use a negative amount to unassign money."}
					</p>
					<div className="flex gap-2">
						<Button
							type="submit"
							size="sm"
							disabled={pending || amount === null}
							className="flex-1"
						>
							{pending ? "Saving…" : "Save"}
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={() => setOpen(false)}
							className="flex-1"
						>
							Cancel
						</Button>
					</div>
				</form>
			</PopoverContent>
		</Popover>
	);
}

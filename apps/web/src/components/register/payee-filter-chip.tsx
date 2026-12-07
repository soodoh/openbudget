import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePayees } from "@/lib/hooks/use-payees";

/** Shows the Register's active Payee filter and lets it be dismissed. */
export function PayeeFilterChip({
	budgetId,
	payeeId,
	onClear,
}: {
	budgetId: string;
	payeeId: string;
	onClear?: () => void;
}) {
	const { data: payees = [] } = usePayees(budgetId);
	const name = payees.find(({ id }) => id === payeeId)?.name ?? "Unknown";
	return (
		<div
			data-testid="payee-filter-chip"
			className="inline-flex w-fit items-center gap-1 rounded-full border bg-muted/50 py-0.5 pr-0.5 pl-3 text-sm"
		>
			<span>
				Payee: <span className="font-medium">{name}</span>
			</span>
			{onClear && (
				<Button
					variant="ghost"
					size="icon-xs"
					className="rounded-full"
					aria-label="Clear Payee filter"
					onClick={onClear}
				>
					<X aria-hidden="true" />
				</Button>
			)}
		</div>
	);
}

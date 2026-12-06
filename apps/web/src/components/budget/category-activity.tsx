import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Popover,
	PopoverContent,
	PopoverTitle,
	PopoverTrigger,
} from "@/components/ui/popover";
import type { GridCategory } from "@/lib/contracts/budget";
import { lastDayOfMonth } from "@/lib/contracts/common";
import { useFormatAmount } from "@/lib/hide-amounts";
import { useTransactions } from "@/lib/hooks/use-transactions";

interface ActivityProps {
	category: GridCategory;
	budgetId: string;
	month: string;
	currency: string;
}

export function CategoryActivity(props: ActivityProps) {
	const [open, setOpen] = useState(false);
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				render={
					<Button
						variant="ghost"
						size="xs"
						className="px-0 font-normal underline decoration-dotted underline-offset-2"
					>
						Activity
					</Button>
				}
			/>
			<PopoverContent align="end">
				<PopoverTitle>{props.category.name} activity</PopoverTitle>
				{open && <TransactionList {...props} />}
			</PopoverContent>
		</Popover>
	);
}

function TransactionList({
	category,
	budgetId,
	month,
	currency,
}: ActivityProps) {
	const formatAmount = useFormatAmount();
	const [cursors, setCursors] = useState<string[]>([]);
	const { data, isError, isPending } = useTransactions(budgetId, {
		categoryId: category.id,
		startDate: `${month}-01`,
		endDate: lastDayOfMonth(month),
		cursor: cursors.at(-1),
	});
	const nextCursor = data?.nextCursor;
	return (
		<>
			{isPending && <p>Loading transactions…</p>}
			{isError && <p role="alert">Could not load category activity.</p>}
			{data &&
				(!data.transactions.length ? (
					<p>No transactions this month.</p>
				) : (
					<ul className="max-h-64 space-y-2 overflow-auto">
						{data.transactions.map((txn) => (
							<li key={txn.id} className="flex justify-between gap-2">
								<span className="min-w-0 break-words">
									{txn.payeeName || txn.memo || txn.accountName}
									<span className="block text-xs text-muted-foreground">
										{txn.date}
									</span>
								</span>
								<span className="shrink-0 tabular-nums">
									{formatAmount(
										txn.splits.length
											? txn.splits
													.filter((split) => split.categoryId === category.id)
													.reduce((sum, split) => sum + split.amount, 0)
											: txn.amount,
										currency,
									)}
								</span>
							</li>
						))}
					</ul>
				))}
			{(cursors.length > 0 || nextCursor) && (
				<div className="flex gap-2">
					<Button
						size="xs"
						variant="outline"
						disabled={!cursors.length}
						onClick={() => setCursors((current) => current.slice(0, -1))}
					>
						Previous
					</Button>
					<Button
						size="xs"
						variant="outline"
						disabled={!nextCursor}
						onClick={() => {
							if (nextCursor) setCursors((current) => [...current, nextCursor]);
						}}
					>
						Next
					</Button>
				</div>
			)}
		</>
	);
}

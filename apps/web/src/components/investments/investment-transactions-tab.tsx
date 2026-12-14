import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
	INVESTMENT_TRANSACTION_KIND_LABELS,
	INVESTMENT_TRANSACTION_KIND_TRAITS,
} from "@/lib/contracts/common";
import type {
	HoldingDto,
	InvestmentTransactionDto,
} from "@/lib/contracts/investments";
import {
	AMOUNT_MASK,
	useAmountEditsLocked,
	useFormatAmount,
	useHideAmounts,
} from "@/lib/hide-amounts";
import {
	useDeleteInvestmentTransaction,
	useInvestmentTransactions,
} from "@/lib/hooks/use-investments";
import { InvestmentTransactionFormDialog } from "./investment-transaction-form-dialog";

interface InvestmentTransactionsTabProps {
	budgetId: string;
	accountId: string;
	budgetCurrency: string;
	holdings: HoldingDto[];
	closed: boolean;
	readOnly: boolean;
}

function describeTransaction(entry: InvestmentTransactionDto): string {
	return [
		INVESTMENT_TRANSACTION_KIND_LABELS[entry.kind],
		entry.holdingSymbol ?? entry.holdingName,
		entry.date,
	]
		.filter(Boolean)
		.join(" ");
}

export function InvestmentTransactionsTab({
	budgetId,
	accountId,
	budgetCurrency,
	holdings,
	closed,
	readOnly,
}: InvestmentTransactionsTabProps) {
	const hideAmounts = useHideAmounts();
	const formatAmount = useFormatAmount();
	const canDelete = !readOnly && !closed;
	const canRecord = !useAmountEditsLocked(readOnly) && !closed;
	const {
		data: entries,
		isPending,
		isError,
		error,
	} = useInvestmentTransactions(budgetId, accountId);
	const deleteTransaction = useDeleteInvestmentTransaction(budgetId, accountId);
	const [dialogOpen, setDialogOpen] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);

	function handleDelete(entry: InvestmentTransactionDto) {
		if (!canDelete) return;
		setActionError(null);
		deleteTransaction.mutate(entry.id, {
			onError: (err) =>
				setActionError(
					err instanceof Error ? err.message : "Failed to delete transaction",
				),
		});
	}

	const dash = <span className="text-muted-foreground">—</span>;

	return (
		<div className="space-y-3" data-testid="investment-transactions-section">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h2 className="text-base font-semibold">Investment Transactions</h2>
				{canRecord && (
					<Button type="button" size="sm" onClick={() => setDialogOpen(true)}>
						<Plus className="size-3.5" />
						Record Transaction
					</Button>
				)}
			</div>
			<p
				className="text-xs text-muted-foreground"
				data-testid="investment-transactions-delete-note"
			>
				Off-budget: these never affect budget Activity, Actual, or reports.
				Deleting a transaction removes the record only; Holdings and the cash
				settlement balance are not reversed, so edit them directly if needed.
			</p>

			{actionError && (
				<Alert variant="destructive">
					<AlertDescription>{actionError}</AlertDescription>
				</Alert>
			)}

			{isPending ? (
				<Skeleton className="h-24 w-full" />
			) : isError ? (
				<Alert variant="destructive">
					<AlertDescription>
						{error instanceof Error
							? error.message
							: "Unable to load investment transactions."}
					</AlertDescription>
				</Alert>
			) : entries.length === 0 ? (
				<div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
					No investment transactions yet.
				</div>
			) : (
				<div className="overflow-x-auto rounded-lg border">
					<table
						className="w-full text-left text-sm"
						aria-label="Investment transactions"
					>
						<thead className="border-b bg-muted/50 text-xs text-muted-foreground">
							<tr>
								<th className="px-3 py-2 font-medium">Date</th>
								<th className="px-3 py-2 font-medium">Type</th>
								<th className="px-3 py-2 font-medium">Holding</th>
								<th className="px-3 py-2 text-right font-medium">Qty</th>
								<th className="px-3 py-2 text-right font-medium">Unit Price</th>
								<th className="px-3 py-2 text-right font-medium">Fees</th>
								<th className="px-3 py-2 text-right font-medium">Total</th>
								<th className="px-3 py-2 font-medium">Memo</th>
								{canDelete && (
									<th className="px-3 py-2 text-right font-medium">Actions</th>
								)}
							</tr>
						</thead>
						<tbody className="divide-y">
							{entries.map((entry) => {
								const traits = INVESTMENT_TRANSACTION_KIND_TRAITS[entry.kind];
								return (
									<tr
										key={entry.id}
										data-testid={`investment-transaction-row-${entry.id}`}
										className="hover:bg-muted/30"
									>
										<td className="px-3 py-2.5 font-mono text-xs">
											{entry.date}
										</td>
										<td className="px-3 py-2.5">
											{INVESTMENT_TRANSACTION_KIND_LABELS[entry.kind]}
										</td>
										<td className="px-3 py-2.5">
											{entry.holdingSymbol ? (
												<span className="font-mono font-medium">
													{entry.holdingSymbol}
												</span>
											) : (
												(entry.holdingName ?? dash)
											)}
										</td>
										<td
											className="px-3 py-2.5 text-right font-mono text-xs tabular-nums"
											data-testid={`investment-transaction-qty-${entry.id}`}
										>
											{traits.quantity
												? hideAmounts
													? AMOUNT_MASK
													: traits.quantity === "split_factor"
														? `×${entry.quantity}`
														: entry.quantity
												: dash}
										</td>
										<td
											className="px-3 py-2.5 text-right font-mono text-xs tabular-nums"
											data-testid={`investment-transaction-price-${entry.id}`}
										>
											{traits.unitPrice
												? formatAmount(entry.unitPrice, entry.currency)
												: dash}
										</td>
										<td
											className="px-3 py-2.5 text-right font-mono text-xs tabular-nums"
											data-testid={`investment-transaction-fees-${entry.id}`}
										>
											{traits.fees
												? formatAmount(entry.fees, entry.currency)
												: dash}
										</td>
										<td
											className="px-3 py-2.5 text-right font-mono text-xs font-medium tabular-nums"
											data-testid={`investment-transaction-total-${entry.id}`}
										>
											{traits.unitPrice || traits.amount
												? formatAmount(entry.totalAmount, entry.currency)
												: dash}
										</td>
										<td className="px-3 py-2.5 text-xs text-muted-foreground">
											{entry.memo}
										</td>
										{canDelete && (
											<td className="px-3 py-2.5 text-right">
												<Button
													type="button"
													variant="ghost"
													size="icon-xs"
													aria-label={`Delete transaction ${describeTransaction(entry)}`}
													title="Delete record (does not reverse holdings or cash)"
													disabled={deleteTransaction.isPending}
													onClick={() => handleDelete(entry)}
												>
													<Trash2 className="size-3.5 text-destructive" />
												</Button>
											</td>
										)}
									</tr>
								);
							})}
						</tbody>
					</table>
				</div>
			)}

			{canRecord && (
				<InvestmentTransactionFormDialog
					budgetId={budgetId}
					accountId={accountId}
					budgetCurrency={budgetCurrency}
					holdings={holdings}
					open={dialogOpen}
					onOpenChange={setDialogOpen}
				/>
			)}
		</div>
	);
}

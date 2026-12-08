import { ChevronDown, ChevronRight, Clock, Play } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { useFormatAmount } from "@/lib/hide-amounts";
import {
	useEnterPendingTransaction,
	usePendingTransactions,
} from "@/lib/hooks/use-bank-sync";

/**
 * The Register's Pending section: Pending Transactions from Bank Sync, shown
 * muted above the ledger. They change no balance; Enter Now promotes one into
 * an uncleared transaction. Renders nothing when there are none.
 */
export function PendingSection({
	budgetId,
	accountId,
	currency,
	readOnly,
}: {
	budgetId: string;
	/** Limits the list to one account; all accounts when omitted. */
	accountId?: string;
	currency: string;
	/** Viewers (and Hide Amounts) see the rows without Enter Now. */
	readOnly: boolean;
}) {
	const [open, setOpen] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const { data = [] } = usePendingTransactions(budgetId);
	const enterNow = useEnterPendingTransaction(budgetId);
	const formatAmount = useFormatAmount();
	const rows = accountId
		? data.filter((row) => row.accountId === accountId)
		: data;
	if (rows.length === 0) return null;

	return (
		<div
			className="rounded-lg border border-dashed bg-muted/30 text-muted-foreground"
			data-testid="pending-transactions-section"
		>
			<Collapsible open={open} onOpenChange={setOpen}>
				<div className="flex items-center gap-2 px-3 py-2">
					<CollapsibleTrigger
						render={
							<Button
								type="button"
								variant="ghost"
								size="sm"
								className="gap-1.5 font-medium"
							/>
						}
					>
						{open ? (
							<ChevronDown className="size-4" />
						) : (
							<ChevronRight className="size-4" />
						)}
						<Clock className="size-4" />
						<span>Pending</span>
						<Badge variant="secondary" data-testid="pending-count">
							{rows.length}
						</Badge>
					</CollapsibleTrigger>
					<span className="text-xs">
						Not yet posted by the bank; not counted in balances.
					</span>
				</div>
				<CollapsibleContent>
					<div className="border-t px-3 py-2">
						{error && (
							<Alert variant="destructive" className="mb-2">
								<AlertDescription>{error}</AlertDescription>
							</Alert>
						)}
						<div className="divide-y">
							{rows.map((row) => {
								const name =
									row.payeeName ?? row.originalStatement ?? "Pending";
								return (
									<div
										key={row.id}
										className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
										data-testid={`pending-row-${row.id}`}
									>
										<div className="flex flex-wrap items-center gap-2">
											<Clock className="size-3.5" aria-hidden="true" />
											<span className="font-mono text-xs">{row.date}</span>
											{!accountId && (
												<Badge variant="outline">{row.accountName}</Badge>
											)}
											<span className="font-medium italic">{name}</span>
											{row.payeeName && row.originalStatement && (
												<span className="text-xs">{row.originalStatement}</span>
											)}
										</div>
										<div className="flex items-center gap-1.5">
											<span className="font-mono text-sm">
												{formatAmount(row.amount, currency)}
											</span>
											{!readOnly && (
												<Button
													type="button"
													variant="outline"
													size="xs"
													disabled={enterNow.isPending}
													aria-label={`Enter Now ${name}`}
													onClick={() => {
														setError(null);
														enterNow.mutate(row.id, {
															onError: (err) =>
																setError(
																	err instanceof Error
																		? err.message
																		: "Failed to enter the pending transaction",
																),
														});
													}}
												>
													<Play className="size-3" />
													Enter Now
												</Button>
											)}
										</div>
									</div>
								);
							})}
						</div>
					</div>
				</CollapsibleContent>
			</Collapsible>
		</div>
	);
}

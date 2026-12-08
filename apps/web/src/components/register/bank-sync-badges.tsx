import { ArrowLeftRight, Link2, Undo2, Unlink } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { TransactionDto } from "@/lib/contracts/ledger";
import {
	useUnlinkTransfer,
	useUnmatchTransaction,
} from "@/lib/hooks/use-bank-sync";

const BADGE_CLASS =
	"h-5 gap-1 border-sky-500/40 bg-sky-500/10 px-1.5 text-[11px] font-medium text-sky-800 dark:text-sky-300";
const UNDO_CLASS =
	"h-5 px-1.5 text-[11px] text-muted-foreground hover:text-foreground";

/**
 * How Bank Sync paired a Register row, with its one-click undo. Rendered once
 * in the payee cell; renders nothing for an unpaired row.
 */
export function BankSyncBadges({
	budgetId,
	transaction,
	readOnly,
	onError,
}: {
	budgetId: string;
	transaction: TransactionDto;
	/** Viewers (and closed accounts) see the badge without the undo. */
	readOnly: boolean;
	onError: (message: string) => void;
}) {
	const unmatch = useUnmatchTransaction(budgetId);
	const unlink = useUnlinkTransfer(budgetId);
	const reportError = (fallback: string) => (err: unknown) =>
		onError(err instanceof Error ? err.message : fallback);

	if (
		transaction.matchState === "transfer_auto_paired" &&
		transaction.transferTransactionId
	) {
		const label = transaction.payeeName ?? "Transfer";
		return (
			<>
				<Badge
					variant="outline"
					data-testid={`auto-paired-badge-${transaction.id}`}
					title="Bank Sync paired these two synced transactions into a transfer"
					className={BADGE_CLASS}
				>
					<ArrowLeftRight className="size-2.5" aria-hidden="true" />
					Auto-paired
				</Badge>
				{!readOnly && (
					<Button
						type="button"
						variant="ghost"
						size="xs"
						disabled={unlink.isPending}
						aria-label={`Unlink ${label}`}
						onClick={() =>
							unlink.mutate(transaction.id, {
								onError: reportError("Failed to unlink transfer"),
							})
						}
						className={UNDO_CLASS}
					>
						<Unlink className="size-2.5" />
						Unlink
					</Button>
				)}
			</>
		);
	}

	if (transaction.matchState !== "matched") return null;
	const label = transaction.payeeName ?? transaction.id;
	return (
		<>
			<Badge
				variant="outline"
				data-testid={`matched-badge-${transaction.id}`}
				title="Transaction Match: this entry adopted a bank-synced transaction"
				className={BADGE_CLASS}
			>
				<Link2 className="size-2.5" aria-hidden="true" />
				Matched
			</Badge>
			{!readOnly && (
				<Button
					type="button"
					variant="ghost"
					size="xs"
					disabled={unmatch.isPending}
					aria-label={`Unmatch ${label}`}
					onClick={() =>
						unmatch.mutate(transaction.id, {
							onError: reportError("Failed to unmatch transaction"),
						})
					}
					className={UNDO_CLASS}
				>
					<Undo2 className="size-2.5" />
					Unmatch
				</Button>
			)}
		</>
	);
}

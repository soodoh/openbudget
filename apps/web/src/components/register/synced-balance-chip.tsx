import { Landmark } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Minor } from "@/lib/contracts/common";
import { formatCurrency } from "@/lib/currency";
import { useBankAccountLinks } from "@/lib/hooks/use-bank-sync";

const syncedAtFormatter = new Intl.DateTimeFormat("en-US", {
	month: "short",
	day: "numeric",
	year: "numeric",
	hour: "numeric",
	minute: "2-digit",
});

/**
 * The bank's balance from the account's latest sync, as a one-click prefill
 * for the Reconcile dialog. Renders nothing for an unlinked account or a
 * link that has not reported a balance yet.
 */
export function SyncedBalanceChip({
	budgetId,
	accountId,
	currency,
	onUse,
}: {
	budgetId: string;
	accountId: string;
	currency: string;
	onUse: (balance: Minor) => void;
}) {
	const { data: links } = useBankAccountLinks(budgetId);
	const link = links?.find((entry) => entry.accountId === accountId);
	if (link?.lastSyncedBalance == null || !link.lastSyncedBalanceAt) {
		return null;
	}
	const balance = link.lastSyncedBalance;
	const amount = formatCurrency(balance, currency);
	const syncedAt = syncedAtFormatter.format(new Date(link.lastSyncedBalanceAt));
	return (
		<Button
			type="button"
			variant="outline"
			size="sm"
			className="h-auto w-full flex-wrap justify-start gap-x-2 gap-y-1 rounded-full py-1.5 text-left text-xs font-normal whitespace-normal"
			aria-label={`Use synced bank balance of ${amount} from ${syncedAt}`}
			onClick={() => onUse(balance)}
		>
			<Landmark aria-hidden="true" className="size-3.5" />
			<span>
				Bank balance <strong className="font-mono">{amount}</strong>
			</span>
			<span className="text-muted-foreground">· synced {syncedAt}</span>
		</Button>
	);
}

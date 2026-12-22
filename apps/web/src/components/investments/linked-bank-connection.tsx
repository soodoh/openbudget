import { Link } from "@tanstack/react-router";
import { Landmark, RefreshCcw } from "lucide-react";
import {
	SyncNowButton,
	SyncNowMessage,
	syncTimestamp,
	useSyncNow,
} from "@/components/settings/bank-connection-sync";
import { Badge } from "@/components/ui/badge";
import type {
	BankAccountLinkDto,
	BankConnectionDto,
} from "@/lib/contracts/bank-sync";
import { BANK_CONNECTION_STATUS_LABELS } from "@/lib/contracts/common";
import { useBankSyncOverview } from "@/lib/hooks/use-bank-sync";

/** The Bank Connection an account is linked to, or null. */
export function useLinkedBankConnection(budgetId: string, accountId: string) {
	const { data: overview } = useBankSyncOverview(budgetId);
	const link = overview?.links.find((entry) => entry.accountId === accountId);
	const connection = overview?.connections.find(
		(entry) => entry.id === link?.bankConnectionId,
	);
	if (!overview || !link || !connection) return null;
	return {
		link,
		connection,
		canSync: overview.status.enabled && overview.permissions.canSync,
	};
}

/**
 * Status of the Bank Connection an Investment Account syncs from and, for an
 * Owner or Editor, Sync Now for this account.
 */
export function LinkedBankConnection({
	budgetId,
	link,
	connection,
	canSync,
}: {
	budgetId: string;
	link: BankAccountLinkDto;
	connection: BankConnectionDto;
	canSync: boolean;
}) {
	const sync = useSyncNow(
		budgetId,
		connection.id,
		"Sync started. Changes appear when it finishes.",
	);
	const healthy = connection.status === "active";
	const notices = connection.providerErrors.filter(
		({ externalAccountId }) =>
			externalAccountId === undefined ||
			externalAccountId === link.externalAccountId,
	);
	return (
		<section
			aria-label="Bank Connection"
			className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
			data-testid="linked-bank-connection"
		>
			<span className="flex items-center gap-1.5 font-medium text-foreground">
				<Landmark aria-hidden="true" className="size-3.5" />
				{connection.displayName}
			</span>
			<Badge variant={healthy ? "secondary" : "destructive"}>
				{BANK_CONNECTION_STATUS_LABELS[connection.status]}
			</Badge>
			{connection.syncing ? (
				<p role="status" className="flex items-center gap-1">
					<RefreshCcw aria-hidden="true" className="size-3.5 animate-spin" />
					Syncing…
				</p>
			) : (
				<p>
					{link.lastSyncedBalanceAt
						? `Last synced ${syncTimestamp.format(new Date(link.lastSyncedBalanceAt))}`
						: "Not synced yet"}
				</p>
			)}
			{canSync && <SyncNowButton sync={sync} linkId={link.id} size="sm" />}
			{!healthy && (
				<Link
					to="/budgets/$budgetId/settings/bank-sync"
					params={{ budgetId }}
					className="underline underline-offset-2 hover:text-foreground"
				>
					Manage Bank Sync
				</Link>
			)}
			{!healthy && connection.lastError && (
				<p className="basis-full text-destructive">{connection.lastError}</p>
			)}
			{notices.map(({ code, message }) => (
				<p key={`${code}:${message}`} className="basis-full">
					{message}
				</p>
			))}
			{canSync && <SyncNowMessage sync={sync} />}
		</section>
	);
}

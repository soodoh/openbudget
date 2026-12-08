import { Link2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
	allowedSyncModes,
	type BankAccountLinkDto,
	type BankConnectionDto,
	type BankExternalAccount,
} from "@/lib/contracts/bank-sync";
import { SYNC_MODE_LABELS } from "@/lib/contracts/common";
import { useSetBankLinkSyncMode } from "@/lib/hooks/use-bank-sync";
import { LinkBankAccountsDialog } from "./link-bank-accounts-dialog";
import { SyncModeSelector } from "./sync-mode-selector";

const dayFormatter = new Intl.DateTimeFormat("en-US", {
	month: "short",
	day: "numeric",
	year: "numeric",
	timeZone: "UTC",
});

/** "Linked to Checking from Dec 1, 2025", or "Not linked". */
export function BankAccountLinkStatus({
	link,
}: {
	link: BankAccountLinkDto | undefined;
}) {
	if (!link) {
		return <p className="text-xs text-muted-foreground">Not linked</p>;
	}
	return (
		<p className="flex items-center gap-1 text-xs text-muted-foreground">
			<Link2 aria-hidden="true" className="size-3" />
			{`Linked to ${link.accountName} from ${dayFormatter.format(
				new Date(`${link.syncStartDate}T00:00:00Z`),
			)}`}
		</p>
	);
}

/**
 * A linked account's Sync Mode. The Owner can switch a Tracking Account
 * between Balance Only and Transactions + Balance; Budget Accounts always
 * import transactions, so they show the mode as text.
 */
export function LinkSyncMode({
	budgetId,
	link,
	externalName,
	canConfigure,
}: {
	budgetId: string;
	link: BankAccountLinkDto;
	externalName: string;
	canConfigure: boolean;
}) {
	const setSyncMode = useSetBankLinkSyncMode(budgetId);
	if (!canConfigure || allowedSyncModes(link.accountType).length === 1) {
		return (
			<p className="text-xs text-muted-foreground">
				{`Sync Mode: ${SYNC_MODE_LABELS[link.syncMode]}`}
			</p>
		);
	}
	return (
		<div className="mt-1 space-y-1">
			<SyncModeSelector
				size="sm"
				label={`Sync Mode for ${externalName}`}
				accountType={link.accountType}
				value={link.syncMode}
				disabled={setSyncMode.isPending}
				onChange={(syncMode) =>
					setSyncMode.mutate({ link, input: { syncMode } })
				}
			/>
			{setSyncMode.error && (
				<p role="alert" className="text-xs text-destructive">
					{setSyncMode.error.message}
				</p>
			)}
		</div>
	);
}

/** Owner only: opens the mapping wizard for the connection's unlinked accounts. */
export function LinkAccountsButton({
	budgetId,
	connection,
	links,
}: {
	budgetId: string;
	connection: BankConnectionDto;
	/** Every link in the Budget, to keep each account linked at most once. */
	links: BankAccountLinkDto[];
}) {
	const [open, setOpen] = useState(false);
	const linkedExternal = new Set(
		links
			.filter((link) => link.bankConnectionId === connection.id)
			.map((link) => link.externalAccountId),
	);
	const unlinked: BankExternalAccount[] = connection.externalAccounts.filter(
		(account) => !linkedExternal.has(account.externalAccountId),
	);
	if (unlinked.length === 0) return null;
	return (
		<>
			<Button type="button" onClick={() => setOpen(true)}>
				<Link2 aria-hidden="true" />
				Link Accounts
			</Button>
			<LinkBankAccountsDialog
				budgetId={budgetId}
				connection={connection}
				unlinked={unlinked}
				linkedAccountIds={new Set(links.map((link) => link.accountId))}
				open={open}
				onOpenChange={setOpen}
			/>
		</>
	);
}

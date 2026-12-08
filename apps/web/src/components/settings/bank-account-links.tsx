import { Link2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
	allowedSyncModes,
	type BankAccountLinkDto,
	type BankConnectionDto,
	type BankExternalAccount,
} from "@/lib/contracts/bank-sync";
import { SYNC_MODE_LABELS, type SyncMode } from "@/lib/contracts/common";
import { useSetBankLinkSyncMode } from "@/lib/hooks/use-bank-sync";
import { LinkBankAccountsDialog } from "./link-bank-accounts-dialog";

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
	const modes = allowedSyncModes(link.accountType);
	if (!canConfigure || modes.length === 1) {
		return (
			<p className="text-xs text-muted-foreground">
				{`Sync Mode: ${SYNC_MODE_LABELS[link.syncMode]}`}
			</p>
		);
	}
	return (
		<div className="mt-1 space-y-1">
			<select
				aria-label={`Sync Mode for ${externalName}`}
				className="h-7 rounded-md border border-input bg-background px-2 text-xs disabled:cursor-not-allowed disabled:opacity-60"
				value={link.syncMode}
				disabled={setSyncMode.isPending}
				onChange={(event) =>
					setSyncMode.mutate({
						link,
						input: { syncMode: event.target.value as SyncMode },
					})
				}
			>
				{modes.map((mode) => (
					<option key={mode} value={mode}>
						{SYNC_MODE_LABELS[mode]}
					</option>
				))}
			</select>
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

import { Link2, RefreshCcw } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type {
	BankAccountLinkDto,
	BankConnectionDto,
	BankExternalAccount,
} from "@/lib/contracts/bank-sync";
import { useSyncBankConnection } from "@/lib/hooks/use-bank-sync";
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

/** Owner or Editor: runs the connection's sync now and reports the result. */
export function SyncNowButton({
	budgetId,
	connectionId,
}: {
	budgetId: string;
	connectionId: string;
}) {
	const sync = useSyncBankConnection(budgetId);
	const run = sync.data?.sync;
	const message = sync.error
		? sync.error.message
		: run && !run.ok
			? run.error
			: run
				? `Imported ${run.importedCount} new ${run.importedCount === 1 ? "transaction" : "transactions"}.`
				: null;
	return (
		<>
			<Button
				type="button"
				variant="outline"
				disabled={sync.isPending}
				onClick={() => sync.mutate(connectionId)}
			>
				<RefreshCcw aria-hidden="true" />
				{sync.isPending ? "Syncing…" : "Sync Now"}
			</Button>
			{message && (
				<p
					role="status"
					className={
						sync.error || (run && !run.ok)
							? "basis-full text-sm text-destructive"
							: "basis-full text-sm text-muted-foreground"
					}
				>
					{message}
				</p>
			)}
		</>
	);
}

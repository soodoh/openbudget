import { AlertTriangle } from "lucide-react";
import { useId } from "react";
import type {
	BankAccountLinkDto,
	BankExternalAccount,
	SyncWarning,
} from "@/lib/contracts/bank-sync";
import { fromMinorUnits } from "@/lib/currency";
import { useFormatAmount } from "@/lib/hide-amounts";

const dayFormatter = new Intl.DateTimeFormat("en-US", {
	month: "short",
	day: "numeric",
	year: "numeric",
	timeZone: "UTC",
});
const formatDay = (day: string) =>
	dayFormatter.format(new Date(`${day}T00:00:00Z`));

/**
 * Provider updates and removals sync refused to apply to reconciled rows,
 * for one Bank Connection's linked accounts. Read-only for every role.
 */
export function BankSyncWarnings({
	links,
	accounts,
}: {
	/** The connection's own links. */
	links: BankAccountLinkDto[];
	accounts: BankExternalAccount[];
}) {
	const headingId = useId();
	const formatAmount = useFormatAmount();
	const warned = links.filter((link) => link.warnings.length > 0);
	if (warned.length === 0) return null;
	const formatter = (link: BankAccountLinkDto) => {
		const currency =
			accounts.find(
				(account) => account.externalAccountId === link.externalAccountId,
			)?.currency ?? "USD";
		return (amount: number) => {
			try {
				return formatAmount(amount, currency);
			} catch {
				// Custom (non-ISO) currencies cannot be formatted by Intl.
				return `${fromMinorUnits(amount, currency)} ${currency}`;
			}
		};
	};
	return (
		<section aria-labelledby={headingId} className="space-y-1.5">
			<h3 id={headingId} className="text-sm font-medium">
				Reconciled transactions left unchanged
			</h3>
			<ul className="space-y-1 text-sm text-muted-foreground">
				{warned.flatMap((link) =>
					link.warnings.map((warning) => (
						<li
							key={`${link.id}:${warning.kind}:${warning.transactionId}`}
							className="flex gap-2"
						>
							<AlertTriangle
								aria-hidden="true"
								className="mt-0.5 size-3.5 shrink-0 text-amber-600"
							/>
							<span>
								{describeWarning(link.accountName, warning, formatter(link))}
							</span>
						</li>
					)),
				)}
			</ul>
		</section>
	);
}

function describeWarning(
	accountName: string,
	warning: SyncWarning,
	format: (amount: number) => string,
): string {
	const row = `a reconciled transaction on ${formatDay(warning.date)}`;
	switch (warning.kind) {
		case "reconciled_changed":
			return `${accountName}: the bank changed ${row} from ${format(warning.amount)} to ${format(warning.providerAmount)} on ${formatDay(warning.providerDate)}. It was left unchanged.`;
		case "reconciled_removed":
			return `${accountName}: the bank removed ${row} (${format(warning.amount)}). It was left in place.`;
	}
}

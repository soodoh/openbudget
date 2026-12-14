import { Link } from "@tanstack/react-router";
import {
	PAYEE_REFERENCE_KIND_KEYS,
	PAYEE_REFERENCE_KIND_LABELS,
	type PayeeListItem,
	type PayeeReferenceCounts,
} from "@/lib/contracts/ledger";

/** e.g. "1 payee", "3 payees". */
export function formatCount(
	count: number,
	singular: string,
	pluralForm: string,
): string {
	return `${count} ${count === 1 ? singular : pluralForm}`;
}

export function formatPayeeUses(count: number): string {
	return formatCount(count, "use", "uses");
}

/** e.g. `"Gym", "Old Cafe"`. */
export function quotePayeeNames(payees: { name: string }[]): string {
	return payees.map(({ name }) => `"${name}"`).join(", ");
}

/** Uses that appear in the Register (transactions, splits, and scheduled entries). */
export function payeeLedgerUseCount(counts: PayeeReferenceCounts): number {
	return (
		counts.transactions +
		counts.splits +
		counts.scheduledTransactions +
		counts.scheduledSplits
	);
}

/** e.g. "3 transactions, 1 split"; empty when the Payee is unused. */
export function formatPayeeUseBreakdown(counts: PayeeReferenceCounts): string {
	return PAYEE_REFERENCE_KIND_KEYS.filter((key) => counts[key] > 0)
		.map((key) => {
			const { one, other } = PAYEE_REFERENCE_KIND_LABELS[key];
			return formatCount(counts[key], one, other);
		})
		.join(", ");
}

/** The Register, across all accounts, filtered to this Payee. */
export function PayeeRegisterLink({
	payee,
	label,
	children,
}: {
	payee: PayeeListItem;
	label?: string;
	children: React.ReactNode;
}) {
	return (
		<Link
			to="/budgets/$budgetId/accounts"
			params={{ budgetId: payee.budgetId }}
			search={{ payeeId: payee.id }}
			aria-label={label}
			className="text-primary underline-offset-4 hover:underline"
		>
			{children}
		</Link>
	);
}

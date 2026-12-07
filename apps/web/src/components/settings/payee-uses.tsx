import { Link } from "@tanstack/react-router";
import type {
	PayeeListItem,
	PayeeReferenceCounts,
} from "@/lib/contracts/ledger";

function plural(count: number, singular: string, pluralForm: string) {
	return `${count} ${count === 1 ? singular : pluralForm}`;
}

export function formatPayeeUses(count: number): string {
	return plural(count, "use", "uses");
}

const BREAKDOWN: [keyof PayeeReferenceCounts, string, string][] = [
	["transactions", "transaction", "transactions"],
	["splits", "split", "splits"],
	["scheduledTransactions", "scheduled transaction", "scheduled transactions"],
	["scheduledSplits", "scheduled split", "scheduled splits"],
];

/** e.g. "3 transactions, 1 split"; empty when the Payee is unused. */
export function formatPayeeUseBreakdown(counts: PayeeReferenceCounts): string {
	return BREAKDOWN.filter(([key]) => counts[key] > 0)
		.map(([key, singular, pluralForm]) =>
			plural(counts[key], singular, pluralForm),
		)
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

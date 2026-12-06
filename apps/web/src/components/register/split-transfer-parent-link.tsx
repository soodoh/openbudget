import { Link } from "@tanstack/react-router";
import type { TransactionDto } from "@/lib/contracts/ledger";

export function SplitTransferParentLink({
	budgetId,
	parent,
}: {
	budgetId: string;
	parent: NonNullable<TransactionDto["splitTransferParent"]>;
}) {
	return (
		<Link
			to="/budgets/$budgetId/accounts/$accountId"
			params={{ budgetId, accountId: parent.accountId }}
			search={{ transactionId: parent.id }}
			className="text-xs font-medium text-primary underline underline-offset-2"
		>
			Open parent split
		</Link>
	);
}

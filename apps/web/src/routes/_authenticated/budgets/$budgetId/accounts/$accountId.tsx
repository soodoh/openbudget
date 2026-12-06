import { createFileRoute } from "@tanstack/react-router";
import { TransactionRegister } from "@/components/register/transaction-register";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/accounts/$accountId",
)({
	validateSearch: (
		search: Record<string, unknown>,
	): { transactionId?: string } =>
		typeof search.transactionId === "string" && search.transactionId
			? { transactionId: search.transactionId }
			: {},
	component: AccountRegisterPage,
});

function AccountRegisterPage(): React.ReactElement {
	const { budgetId, accountId } = Route.useParams();
	const { transactionId } = Route.useSearch();
	return (
		<TransactionRegister
			budgetId={budgetId}
			accountId={accountId}
			focusedTransactionId={transactionId}
		/>
	);
}

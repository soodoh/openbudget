import { createFileRoute } from "@tanstack/react-router";
import { TransactionRegister } from "@/components/register/transaction-register";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/accounts/$accountId",
)({
	component: AccountRegisterPage,
});

function AccountRegisterPage(): React.ReactElement {
	const { budgetId, accountId } = Route.useParams();
	return <TransactionRegister budgetId={budgetId} accountId={accountId} />;
}

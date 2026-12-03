import { createFileRoute } from "@tanstack/react-router";
import { TransactionRegister } from "@/components/register/transaction-register";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/accounts/",
)({
	component: AllAccountsPage,
});

function AllAccountsPage(): React.ReactElement {
	const { budgetId } = Route.useParams();
	return <TransactionRegister budgetId={budgetId} />;
}

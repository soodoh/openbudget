import { createFileRoute } from "@tanstack/react-router";
import { TransactionRegister } from "@/components/register/transaction-register";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/accounts/",
)({
	validateSearch: (search: Record<string, unknown>): { payeeId?: string } =>
		typeof search.payeeId === "string" && search.payeeId
			? { payeeId: search.payeeId }
			: {},
	component: AllAccountsPage,
});

function AllAccountsPage(): React.ReactElement {
	const { budgetId } = Route.useParams();
	const { payeeId } = Route.useSearch();
	const navigate = Route.useNavigate();
	return (
		<TransactionRegister
			budgetId={budgetId}
			payeeId={payeeId}
			onClearPayeeFilter={() => navigate({ search: {} })}
		/>
	);
}

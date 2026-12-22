import { createFileRoute } from "@tanstack/react-router";
import { TransactionRegister } from "@/components/register/transaction-register";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/accounts/",
)({
	validateSearch: (
		search: Record<string, unknown>,
	): { payeeId?: string; reviewStatus?: "needs_review" } => ({
		...(typeof search.payeeId === "string" && search.payeeId
			? { payeeId: search.payeeId }
			: {}),
		...(search.reviewStatus === "needs_review"
			? { reviewStatus: search.reviewStatus }
			: {}),
	}),
	component: AllAccountsPage,
});

function AllAccountsPage(): React.ReactElement {
	const { budgetId } = Route.useParams();
	const { payeeId, reviewStatus } = Route.useSearch();
	const navigate = Route.useNavigate();
	return (
		<TransactionRegister
			budgetId={budgetId}
			payeeId={payeeId}
			reviewStatus={reviewStatus}
			onClearPayeeFilter={() => navigate({ search: {} })}
		/>
	);
}

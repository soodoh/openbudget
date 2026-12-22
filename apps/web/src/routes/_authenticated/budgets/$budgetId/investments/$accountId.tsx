import { createFileRoute } from "@tanstack/react-router";
import { InvestmentAccountDetailView } from "@/components/investments/investment-account-detail";
import { useBudgets } from "@/lib/hooks/use-budgets";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/investments/$accountId",
)({ component: InvestmentAccountDetailRoute });

function InvestmentAccountDetailRoute(): React.ReactElement {
	const { budgetId, accountId } = Route.useParams();
	const { data: budgets, isPending, isError } = useBudgets();
	const budget = budgets?.find(({ id }) => id === budgetId);
	if (isPending) return <p role="status">Loading budget…</p>;
	if (isError || !budget) {
		return (
			<p role="alert" className="text-destructive">
				Unable to load this budget.
			</p>
		);
	}
	return (
		<InvestmentAccountDetailView
			key={accountId}
			budgetId={budget.id}
			accountId={accountId}
			readOnly={budget.role === "viewer"}
		/>
	);
}

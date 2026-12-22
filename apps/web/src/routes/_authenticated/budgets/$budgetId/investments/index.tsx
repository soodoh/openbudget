import { createFileRoute } from "@tanstack/react-router";
import { InvestmentsPortfolio } from "@/components/investments/investments-portfolio";
import { useBudgets } from "@/lib/hooks/use-budgets";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/investments/",
)({ component: InvestmentsPortfolioRoute });

function InvestmentsPortfolioRoute(): React.ReactElement {
	const { budgetId } = Route.useParams();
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
		<InvestmentsPortfolio
			key={budget.id}
			budgetId={budget.id}
			currency={budget.currency}
			readOnly={budget.role === "viewer"}
		/>
	);
}

import { createFileRoute } from "@tanstack/react-router";
import { BudgetView } from "@/components/budget/budget-view";
import { useBudgets } from "@/lib/hooks/use-budgets";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/budget",
)({
	component: BudgetViewPage,
});

function BudgetViewPage(): React.ReactElement {
	const { budgetId } = Route.useParams();
	const { data: budgets } = useBudgets();
	const budget = budgets?.find((budget) => budget.id === budgetId);
	return (
		<BudgetView
			key={budgetId}
			budgetId={budgetId}
			readOnly={budget?.role !== "owner" && budget?.role !== "editor"}
			mode={budget?.mode}
			currency={budget?.currency}
		/>
	);
}

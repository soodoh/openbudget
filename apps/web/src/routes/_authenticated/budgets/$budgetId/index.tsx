import { createFileRoute } from "@tanstack/react-router";
import { BudgetView } from "@/components/budget/budget-view";

import { useBudgets } from "@/lib/hooks/use-budgets";

export const Route = createFileRoute("/_authenticated/budgets/$budgetId/")({
	component: BudgetViewPage,
});

function BudgetViewPage(): React.ReactElement {
	const { budgetId } = Route.useParams();
	const { data } = useBudgets();
	const role = data?.find((budget) => budget.id === budgetId)?.role;
	return (
		<BudgetView
			key={budgetId}
			budgetId={budgetId}
			readOnly={role !== "owner" && role !== "editor"}
		/>
	);
}

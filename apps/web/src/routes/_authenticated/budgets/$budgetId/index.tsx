import { createFileRoute } from "@tanstack/react-router";
import { BudgetView } from "@/components/budget/budget-view";

export const Route = createFileRoute("/_authenticated/budgets/$budgetId/")({
	component: BudgetViewPage,
});

function BudgetViewPage(): React.ReactElement {
	const { budgetId } = Route.useParams();
	return <BudgetView key={budgetId} budgetId={budgetId} />;
}

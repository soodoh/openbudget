import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/budgets/$budgetId")({
	component: BudgetLayout,
});

function BudgetLayout(): React.ReactElement {
	return <Outlet />;
}

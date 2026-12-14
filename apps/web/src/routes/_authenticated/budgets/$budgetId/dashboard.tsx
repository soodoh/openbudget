import { createFileRoute } from "@tanstack/react-router";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { useBudgets } from "@/lib/hooks/use-budgets";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/dashboard",
)({ component: BudgetDashboardPage });

function BudgetDashboardPage(): React.ReactElement {
	const { budgetId } = Route.useParams();
	const { session } = Route.useRouteContext();
	const { data: budgets, isPending, isError } = useBudgets();
	const budget = budgets?.find(({ id }) => id === budgetId);
	if (isPending) return <p role="status">Loading budget…</p>;
	if (isError || !budget)
		return (
			<p role="alert" className="text-destructive">
				Unable to load this budget.
			</p>
		);
	return (
		<DashboardShell
			key={`${session.user.id}:${budget.id}`}
			userId={session.user.id}
			budget={budget}
		/>
	);
}

import { createFileRoute } from "@tanstack/react-router";
import { Reports } from "@/components/reports/reports";
import { useBudgets } from "@/lib/hooks/use-budgets";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/reports",
)({ component: BudgetReportsPage });

function BudgetReportsPage(): React.ReactElement {
	const { budgetId } = Route.useParams();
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
		<Reports
			key={budget.id}
			budgetId={budget.id}
			currency={budget.currency}
			timezone={budget.timezone}
			mode={budget.mode}
			readOnly={budget.role === "viewer"}
		/>
	);
}

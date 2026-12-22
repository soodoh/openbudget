import { createFileRoute } from "@tanstack/react-router";
import { LoanPlannerPage } from "@/components/loans/loan-planner-page";
import { useBudgets } from "@/lib/hooks/use-budgets";

export const Route = createFileRoute("/_authenticated/budgets/$budgetId/loans")(
	{ component: LoanPlannerRoute },
);

function LoanPlannerRoute(): React.ReactElement {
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
		<LoanPlannerPage
			key={budget.id}
			budgetId={budget.id}
			currency={budget.currency}
			timezone={budget.timezone}
			readOnly={budget.role === "viewer"}
		/>
	);
}

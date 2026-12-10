import { createFileRoute } from "@tanstack/react-router";
import { RecurringPage } from "@/components/recurring/recurring-page";
import { useBudgets } from "@/lib/hooks/use-budgets";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/recurring",
)({ component: RecurringRoute });

function RecurringRoute(): React.ReactElement {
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
		<RecurringPage
			key={budget.id}
			budgetId={budget.id}
			budgetMode={budget.mode}
			currency={budget.currency}
			timezone={budget.timezone}
			readOnly={budget.role === "viewer"}
		/>
	);
}

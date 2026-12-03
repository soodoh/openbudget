import { createFileRoute } from "@tanstack/react-router";
import { ReflectReports } from "@/components/reports/reflect-reports";
import { useBudgets } from "@/lib/hooks/use-budgets";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/reflect",
)({ component: ReflectReportsPage });

function ReflectReportsPage(): React.ReactElement {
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
		<ReflectReports
			key={budget.id}
			budgetId={budget.id}
			currency={budget.currency}
		/>
	);
}

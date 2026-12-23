import { createFileRoute, Navigate } from "@tanstack/react-router";
import { ForecastGoalsPage } from "@/components/goals/forecast-goals-page";
import { goalModeRefusal } from "@/lib/contracts/common";
import { useBudgets } from "@/lib/hooks/use-budgets";

export const Route = createFileRoute("/_authenticated/budgets/$budgetId/goals")(
	{ component: GoalsRoute },
);

function GoalsRoute(): React.ReactElement {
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
	if (goalModeRefusal(budget.mode) !== null) {
		return (
			<Navigate
				to="/budgets/$budgetId"
				params={{ budgetId: budget.id }}
				replace
			/>
		);
	}
	return (
		<ForecastGoalsPage
			key={budget.id}
			budgetId={budget.id}
			currency={budget.currency}
			timezone={budget.timezone}
			readOnly={budget.role === "viewer"}
		/>
	);
}

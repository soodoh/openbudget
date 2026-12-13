import { createFileRoute } from "@tanstack/react-router";
import { ReviewQueuePage } from "@/components/review/review-queue-page";
import { useBudgets } from "@/lib/hooks/use-budgets";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/review",
)({ component: ReviewRoute });

function ReviewRoute(): React.ReactElement {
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
		<ReviewQueuePage
			key={budget.id}
			budgetId={budget.id}
			budgetMode={budget.mode}
			currency={budget.currency}
			currentUserId={session.user.id}
			readOnly={budget.role === "viewer"}
		/>
	);
}

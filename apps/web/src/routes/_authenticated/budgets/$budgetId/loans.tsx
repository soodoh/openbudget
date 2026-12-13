import { createFileRoute } from "@tanstack/react-router";
import { LoanPlannerPage } from "@/components/loans/loan-planner-page";
import { useBudgets } from "@/lib/hooks/use-budgets";

export const Route = createFileRoute("/_authenticated/budgets/$budgetId/loans")(
	{
		validateSearch: (
			search: Record<string, unknown>,
		): { accountId?: string } => ({
			...(typeof search.accountId === "string" && search.accountId.trim()
				? { accountId: search.accountId }
				: {}),
		}),
		component: LoansRoute,
	},
);

function LoansRoute(): React.ReactElement {
	const { budgetId } = Route.useParams();
	const { accountId } = Route.useSearch();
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
			readOnly={budget.role === "viewer"}
			initialAccountId={accountId}
		/>
	);
}

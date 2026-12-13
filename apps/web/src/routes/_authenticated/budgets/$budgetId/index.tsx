import { createFileRoute } from "@tanstack/react-router";
import { BudgetLandingRedirect } from "@/components/navigation/budget-landing-redirect";

export const Route = createFileRoute("/_authenticated/budgets/$budgetId/")({
	component: BudgetLandingPage,
});

function BudgetLandingPage(): React.ReactElement {
	const { budgetId } = Route.useParams();
	return <BudgetLandingRedirect key={budgetId} budgetId={budgetId} />;
}

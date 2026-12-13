import { createFileRoute } from "@tanstack/react-router";
import { BudgetSettings } from "@/components/settings/budget-settings";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/settings",
)({ component: BudgetSettingsPage });

function BudgetSettingsPage(): React.ReactElement {
	const { budgetId } = Route.useParams();
	const { session } = Route.useRouteContext();
	return (
		<BudgetSettings
			key={budgetId}
			budgetId={budgetId}
			userId={session.user.id}
			signedInEmail={session.user.email}
		/>
	);
}

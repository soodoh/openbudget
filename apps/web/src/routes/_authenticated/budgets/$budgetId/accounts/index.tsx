import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/accounts/",
)({
	component: AllAccountsPage,
});

function AllAccountsPage(): React.ReactElement {
	const { budgetId } = Route.useParams();
	return (
		<div className="p-4">
			<h2 className="text-xl font-semibold">All Accounts</h2>
			<p className="text-sm text-muted-foreground">Budget: {budgetId}</p>
		</div>
	);
}

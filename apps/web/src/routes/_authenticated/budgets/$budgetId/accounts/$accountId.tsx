import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/accounts/$accountId",
)({
	component: AccountRegisterPage,
});

function AccountRegisterPage(): React.ReactElement {
	const { accountId } = Route.useParams();
	return (
		<div className="p-4">
			<h2 className="text-xl font-semibold">Account Register</h2>
			<p className="text-sm text-muted-foreground">Account: {accountId}</p>
		</div>
	);
}

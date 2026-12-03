import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/settings",
)({
	component: BudgetSettingsPage,
});

function BudgetSettingsPage(): React.ReactElement {
	return (
		<div className="p-4">
			<h2 className="text-xl font-semibold">Budget Settings</h2>
		</div>
	);
}

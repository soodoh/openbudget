import { createFileRoute } from "@tanstack/react-router";
import { PayeesSettings } from "@/components/settings/payees-settings";
import { useBudgets } from "@/lib/hooks/use-budgets";

// `settings_` keeps this page out of the leaf Budget Settings route while
// sharing its URL prefix.
export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/settings_/payees",
)({ component: PayeesSettingsPage });

function PayeesSettingsPage(): React.ReactElement {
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
		<PayeesSettings key={budgetId} budgetId={budgetId} role={budget.role} />
	);
}

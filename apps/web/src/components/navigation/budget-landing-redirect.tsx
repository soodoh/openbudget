import { Navigate } from "@tanstack/react-router";
import { DASHBOARD_LANDING_TAB_ROUTES } from "@/lib/contracts/dashboard";
import { useDashboardPreferences } from "@/lib/hooks/use-dashboard-preferences";

export function BudgetLandingRedirect({
	userId,
	budgetId,
}: {
	userId: string;
	budgetId: string;
}): React.ReactElement {
	const { data, isPending, isFetching, isError } = useDashboardPreferences(
		userId,
		budgetId,
		{ refetchOnMount: "always" },
	);

	if (isPending || isFetching) {
		return <p role="status">Opening budget…</p>;
	}
	if (isError || !data) {
		return (
			<p role="alert" className="text-destructive">
				Unable to load this budget.
			</p>
		);
	}

	return (
		<Navigate
			to={DASHBOARD_LANDING_TAB_ROUTES[data.resolvedLandingTab]}
			params={{ budgetId }}
			replace
		/>
	);
}

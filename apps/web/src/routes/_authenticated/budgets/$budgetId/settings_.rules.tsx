import { createFileRoute } from "@tanstack/react-router";
import {
	ruleEditorTargetFromSearch,
	validateRuleEditorSearch,
} from "@/components/rules/rule-editor-draft";
import { RulesSettings } from "@/components/rules/rules-settings";
import { useBudgets } from "@/lib/hooks/use-budgets";

// `settings_` keeps this page out of the leaf Budget Settings route while
// sharing its URL prefix. `?rule=<id>` opens a saved rule in the editor;
// `?draft=<TransactionRuleDraft>` opens a pre-filled new rule.
export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/settings_/rules",
)({ validateSearch: validateRuleEditorSearch, component: RulesSettingsPage });

function RulesSettingsPage(): React.ReactElement {
	const { budgetId } = Route.useParams();
	const search = Route.useSearch();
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
		<RulesSettings
			key={budgetId}
			budgetId={budgetId}
			role={budget.role}
			mode={budget.mode}
			currency={budget.currency}
			showAttributionOnSolo={budget.showAttributionOnSolo}
			initialEditor={ruleEditorTargetFromSearch(search)}
		/>
	);
}

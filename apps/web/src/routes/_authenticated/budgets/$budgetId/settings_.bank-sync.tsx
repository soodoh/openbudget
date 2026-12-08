import { createFileRoute } from "@tanstack/react-router";
import { BankSyncSettings } from "@/components/settings/bank-sync-settings";

// `settings_` keeps this page out of the leaf Budget Settings route while
// sharing its URL prefix.
export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/settings_/bank-sync",
)({ component: BankSyncSettingsPage });

function BankSyncSettingsPage(): React.ReactElement {
	const { budgetId } = Route.useParams();
	return <BankSyncSettings key={budgetId} budgetId={budgetId} />;
}

import { createFileRoute } from "@tanstack/react-router";
import { MarketDataSettings } from "@/components/settings/market-data-settings";

// `settings_` keeps this page out of the leaf Budget Settings route while
// sharing its URL prefix.
export const Route = createFileRoute(
	"/_authenticated/budgets/$budgetId/settings_/market-data",
)({ component: MarketDataSettingsPage });

function MarketDataSettingsPage(): React.ReactElement {
	const { budgetId } = Route.useParams();
	return <MarketDataSettings key={budgetId} budgetId={budgetId} />;
}

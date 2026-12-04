/**
 * THROWAWAY PROTOTYPE ROUTE — do not merge to main.
 * Three structurally different variants of the Forecast Mode budget grid
 * (Category/Flex layouts, Group-Level Budgeting, Rollover pacing bars,
 * Apply to future months, and 12-Month Yearly Calendar), switchable via `?variant=A|B|C`,
 * hosted on `/prototype/forecast-budget` inside OpenBudget's real sidebar chrome.
 */
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useForecastPrototypeState } from "@/components/budget/prototype-forecast-data";
import { PrototypeAppChrome } from "@/components/budget/prototype-forecast-shared";
import { ForecastVariantA } from "@/components/budget/prototype-forecast-variant-a";
import { ForecastVariantB } from "@/components/budget/prototype-forecast-variant-b";
import { ForecastVariantC } from "@/components/budget/prototype-forecast-variant-c";
import {
	PrototypeSwitcher,
	type PrototypeVariantOption,
} from "@/components/prototype/prototype-switcher";

type VariantKey = "A" | "B" | "C";

const VARIANTS: readonly PrototypeVariantOption<VariantKey>[] = [
	{ key: "A", name: "Split Inspector" },
	{ key: "B", name: "Command Ledger" },
	{ key: "C", name: "Flex Cockpit" },
];

function parseVariant(raw: unknown): VariantKey {
	if (raw === "A" || raw === "B" || raw === "C") return raw;
	return "A";
}

export const Route = createFileRoute("/prototype/forecast-budget")({
	validateSearch: (search: Record<string, unknown>) => ({
		variant: parseVariant(search.variant),
	}),
	component: ForecastBudgetPrototypePage,
});

function ForecastBudgetPrototypePage(): React.ReactElement {
	const { variant } = Route.useSearch();
	const navigate = useNavigate({ from: Route.fullPath });
	const { state, computed, actions } = useForecastPrototypeState();

	function handleSelectVariant(next: VariantKey) {
		void navigate({
			search: { variant: next },
			replace: true,
		});
	}

	return (
		<PrototypeAppChrome
			state={state}
			onToggleHideAmounts={actions.toggleHideAmounts}
			onResetDemo={actions.resetDemo}
		>
			{variant === "A" && (
				<ForecastVariantA state={state} computed={computed} actions={actions} />
			)}
			{variant === "B" && (
				<ForecastVariantB state={state} computed={computed} actions={actions} />
			)}
			{variant === "C" && (
				<ForecastVariantC state={state} computed={computed} actions={actions} />
			)}
			<PrototypeSwitcher
				variants={VARIANTS}
				current={variant}
				onSelect={handleSelectVariant}
			/>
		</PrototypeAppChrome>
	);
}

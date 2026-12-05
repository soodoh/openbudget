/**
 * THROWAWAY PROTOTYPE ROUTE — do not merge to main.
 * Three radically different UI variants of the interactive Cash Flow Report Sankey
 * diagram and Customizable Dashboard, switchable via `?variant=A|B|C` (and optional
 * `?surface=reports|dashboard`) on `/prototype/cash-flow-dashboard`.
 */
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
	PrototypeSwitcher,
	type PrototypeVariantOption,
} from "@/components/prototype/prototype-switcher";
import {
	type PrototypeSurface,
	useCashFlowPrototypeState,
} from "@/components/reports/prototype-cashflow-data";
import { PrototypeCashFlowChrome } from "@/components/reports/prototype-cashflow-shared";
import { CashFlowVariantA } from "@/components/reports/prototype-cashflow-variant-a";
import { CashFlowVariantB } from "@/components/reports/prototype-cashflow-variant-b";
import { CashFlowVariantC } from "@/components/reports/prototype-cashflow-variant-c";

type VariantKey = "A" | "B" | "C";

const VARIANTS: readonly PrototypeVariantOption<VariantKey>[] = [
	{ key: "A", name: "Split Studio & Bento Grid" },
	{ key: "B", name: "Filter Rail Workbench & Executive Brief" },
	{ key: "C", name: "Full-Canvas Flow Deck & Focus Stream" },
];

function parseVariant(raw: unknown): VariantKey {
	if (raw === "A" || raw === "B" || raw === "C") return raw;
	return "A";
}

function parseSurface(raw: unknown): PrototypeSurface {
	if (raw === "dashboard") return "dashboard";
	return "reports";
}

export const Route = createFileRoute("/prototype/cash-flow-dashboard")({
	validateSearch: (search: Record<string, unknown>) => ({
		variant: parseVariant(search.variant),
		surface: parseSurface(search.surface),
	}),
	component: CashFlowDashboardPrototypePage,
});

function CashFlowDashboardPrototypePage(): React.ReactElement {
	const { variant, surface } = Route.useSearch();
	const navigate = useNavigate({ from: Route.fullPath });
	const { state, cashFlow, actions } = useCashFlowPrototypeState(surface);

	const effectiveState = { ...state, surface };

	function handleSelectVariant(next: VariantKey) {
		void navigate({
			search: { variant: next, surface },
			replace: true,
		});
	}

	const wrappedActions = {
		...actions,
		setSurface: (nextSurface: PrototypeSurface) => {
			actions.setSurface(nextSurface);
			void navigate({
				search: { variant, surface: nextSurface },
				replace: true,
			});
		},
	};

	return (
		<PrototypeCashFlowChrome state={effectiveState} actions={wrappedActions}>
			{variant === "A" && (
				<CashFlowVariantA
					state={effectiveState}
					cashFlow={cashFlow}
					actions={wrappedActions}
				/>
			)}
			{variant === "B" && (
				<CashFlowVariantB
					state={effectiveState}
					cashFlow={cashFlow}
					actions={wrappedActions}
				/>
			)}
			{variant === "C" && (
				<CashFlowVariantC
					state={effectiveState}
					cashFlow={cashFlow}
					actions={wrappedActions}
				/>
			)}
			<PrototypeSwitcher
				variants={VARIANTS}
				current={variant}
				onSelect={handleSelectVariant}
			/>
		</PrototypeCashFlowChrome>
	);
}

/**
 * THROWAWAY PROTOTYPE ROUTE — do not merge to main.
 * Three radically different UI variants of Forecast Mode Goals (Save Up Fund Allocations,
 * Spend from Goal, Pay Down Double-Count Guard) and the shared Multi-Debt / Single-Loan
 * Loan Planner Payoff Simulator, switchable via `?variant=A|B|C` on `/prototype/goals-loan-planner`.
 */
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useGoalsPrototypeState } from "@/components/goals/prototype-goals-data";
import { PrototypeGoalsChrome } from "@/components/goals/prototype-goals-shared";
import { GoalsVariantA } from "@/components/goals/prototype-goals-variant-a";
import { GoalsVariantB } from "@/components/goals/prototype-goals-variant-b";
import { GoalsVariantC } from "@/components/goals/prototype-goals-variant-c";
import {
	PrototypeSwitcher,
	type PrototypeVariantOption,
} from "@/components/prototype/prototype-switcher";

type VariantKey = "A" | "B" | "C";

const VARIANTS: readonly PrototypeVariantOption<VariantKey>[] = [
	{ key: "A", name: "Cards + Account Rail & Split Lab" },
	{ key: "B", name: "Allocation Matrix & Dual Workbench" },
	{ key: "C", name: "Master-Detail Rail & Strategy Arena" },
];

function parseVariant(raw: unknown): VariantKey {
	if (raw === "A" || raw === "B" || raw === "C") return raw;
	return "A";
}

export const Route = createFileRoute("/prototype/goals-loan-planner")({
	validateSearch: (search: Record<string, unknown>) => ({
		variant: parseVariant(search.variant),
	}),
	component: GoalsLoanPlannerPrototypePage,
});

function GoalsLoanPlannerPrototypePage(): React.ReactElement {
	const { variant } = Route.useSearch();
	const navigate = useNavigate({ from: Route.fullPath });
	const { state, goalsView, singleLoan, multiDebt, actions } =
		useGoalsPrototypeState();

	function handleSelectVariant(next: VariantKey) {
		void navigate({
			search: { variant: next },
			replace: true,
		});
	}

	return (
		<PrototypeGoalsChrome state={state} goalsView={goalsView} actions={actions}>
			{variant === "A" && (
				<GoalsVariantA
					state={state}
					goalsView={goalsView}
					singleLoan={singleLoan}
					multiDebt={multiDebt}
					actions={actions}
				/>
			)}
			{variant === "B" && (
				<GoalsVariantB
					state={state}
					goalsView={goalsView}
					singleLoan={singleLoan}
					multiDebt={multiDebt}
					actions={actions}
				/>
			)}
			{variant === "C" && (
				<GoalsVariantC
					state={state}
					goalsView={goalsView}
					singleLoan={singleLoan}
					multiDebt={multiDebt}
					actions={actions}
				/>
			)}
			<PrototypeSwitcher
				variants={VARIANTS}
				current={variant}
				onSelect={handleSelectVariant}
			/>
		</PrototypeGoalsChrome>
	);
}

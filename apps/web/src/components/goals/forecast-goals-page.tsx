import { useLoanPlannerSection } from "@/components/loans/use-loan-planner-section";
import { GoalsPage } from "./goals-page";
import { LOAN_PLANNER_SECTION_ID } from "./planner-rail";

/**
 * **Forecast Mode**'s Goals page: the **Goals** with the **Loan Planner** below
 * them in the rail. The planner is mounted here, so the Strategy Arena's inputs
 * outlast a look at a Goal.
 */
export function ForecastGoalsPage(props: {
	budgetId: string;
	currency: string;
	timezone: string;
	readOnly: boolean;
}) {
	const planner = useLoanPlannerSection(props);
	return (
		<GoalsPage
			{...props}
			extraSections={(selected, onSelect) => [
				planner.section(
					selected?.kind === "custom" ? selected.id : null,
					(id) =>
						onSelect({
							kind: "custom",
							sectionId: LOAN_PLANNER_SECTION_ID,
							id,
						}),
				),
			]}
			renderExtraCanvas={({ id }) => planner.detail(id)}
			hasExtraItem={({ id }) => planner.has(id)}
			extraError={planner.error}
		/>
	);
}

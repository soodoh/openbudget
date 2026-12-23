import {
	LOAN_PLANNER_SECTION_ID,
	type PlannerRailSection,
} from "@/components/goals/planner-rail";
import { Skeleton } from "@/components/ui/skeleton";
import { currentBudgetMonth } from "@/lib/planning/budget-month";
import { LoanDetail } from "./loan-detail";
import { LoanRailList } from "./loan-rail-list";
import { usePlannerLoans } from "./use-planner-loans";

/**
 * The **Loan Planner** as one unit for any planner rail: the rail section, and
 * the detail view of each loan in it. Items are account IDs. The page that
 * mounts it owns which one is selected.
 */
export function useLoanPlannerSection({
	budgetId,
	currency,
	timezone,
	readOnly,
}: {
	budgetId: string;
	currency: string;
	timezone: string;
	readOnly: boolean;
}) {
	const currentMonth = currentBudgetMonth(timezone);
	const { loans, isPending, error } = usePlannerLoans(budgetId, currentMonth);

	return {
		loans,
		isPending,
		error,
		section: (
			selectedId: string | null,
			onSelect: (accountId: string) => void,
		): PlannerRailSection => ({
			id: LOAN_PLANNER_SECTION_ID,
			title: "Loans",
			trailingHeader: "Balance",
			content: (
				<LoanRailList
					loans={loans}
					selectedId={selectedId}
					onSelect={onSelect}
					currency={currency}
				/>
			),
		}),
		detail: (accountId: string): React.ReactNode => {
			if (isPending) return <Skeleton className="h-80" />;
			const loan = loans.find(({ account }) => account.id === accountId);
			if (!loan) {
				return (
					<p className="text-sm text-muted-foreground">
						This account isn't an open Loan Account or a card carrying a
						balance.
					</p>
				);
			}
			return (
				<LoanDetail
					key={accountId}
					budgetId={budgetId}
					loan={loan}
					currentMonth={currentMonth}
					currency={currency}
					readOnly={readOnly}
				/>
			);
		},
	};
}

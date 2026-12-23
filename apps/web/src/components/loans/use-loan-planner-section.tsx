import { useState } from "react";
import {
	LOAN_PLANNER_SECTION_ID,
	type PlannerRailSection,
} from "@/components/goals/planner-rail";
import { Skeleton } from "@/components/ui/skeleton";
import { currentBudgetMonth } from "@/lib/planning/budget-month";
import { LoanDetail } from "./loan-detail";
import { LoanRailList } from "./loan-rail-list";
import {
	DEFAULT_ARENA_INPUTS,
	STRATEGY_ARENA_ID,
	StrategyArena,
} from "./strategy-arena";
import { usePlannerLoans } from "./use-planner-loans";

/**
 * The **Loan Planner** as one unit for any planner rail: the rail section, and
 * the detail view of each item in it. Items are account IDs, plus
 * `STRATEGY_ARENA_ID`. The page that mounts it owns which one is selected.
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
	// Kept here so the Arena's inputs outlast a look at one of its debts.
	const [arenaInputs, setArenaInputs] = useState(DEFAULT_ARENA_INPUTS);

	return {
		loans,
		isPending,
		error,
		/**
		 * Whether `detail` has something to show for this item; null while the
		 * first read hasn't said which accounts are debts.
		 */
		has: (itemId: string): boolean | null => {
			if (itemId === STRATEGY_ARENA_ID) return true;
			if (isPending) return null;
			return loans.some(({ account }) => account.id === itemId);
		},
		section: (
			selectedId: string | null,
			onSelect: (itemId: string) => void,
		): PlannerRailSection => ({
			id: LOAN_PLANNER_SECTION_ID,
			title: "Loans",
			trailingHeader: "Balance",
			content: isPending ? (
				// Cached balances are from before due interest posted.
				<div role="status" aria-label="Loading loans">
					<Skeleton className="h-24" />
				</div>
			) : error && loans.length === 0 ? (
				<p className="px-1.5 py-2 text-xs text-muted-foreground">
					Couldn't load loans.
				</p>
			) : (
				<LoanRailList
					loans={loans}
					selectedId={selectedId}
					onSelect={onSelect}
					currency={currency}
				/>
			),
		}),
		detail: (itemId: string): React.ReactNode => {
			if (isPending) return <Skeleton className="h-80" />;
			if (itemId === STRATEGY_ARENA_ID) {
				return (
					<StrategyArena
						budgetId={budgetId}
						loans={loans}
						inputs={arenaInputs}
						onInputsChange={setArenaInputs}
						currentMonth={currentMonth}
						currency={currency}
						readOnly={readOnly}
					/>
				);
			}
			const loan = loans.find(({ account }) => account.id === itemId);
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
					key={itemId}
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

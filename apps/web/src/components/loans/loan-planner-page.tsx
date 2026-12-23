import { ArrowLeft, Landmark, Lock } from "lucide-react";
import { useState } from "react";
import { PlannerRailSectionView } from "@/components/goals/planner-rail";
import { AddAccountDialog } from "@/components/navigation/add-account-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAmountEditsLocked } from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";
import { STRATEGY_ARENA_ID } from "./strategy-arena";
import { useLoanPlannerSection } from "./use-loan-planner-section";

export function LoanPlannerPage({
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
	const planner = useLoanPlannerSection({
		budgetId,
		currency,
		timezone,
		readOnly,
	});
	const { loans, isPending, error } = planner;
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [mobileShowDetail, setMobileShowDetail] = useState(false);
	// The pick, else the first debt. Without any debt there is nothing to show.
	const shownLoan =
		loans.find(({ account }) => account.id === selectedId) ?? loans.at(0);
	const selected =
		shownLoan && selectedId === STRATEGY_ARENA_ID
			? STRATEGY_ARENA_ID
			: shownLoan?.account.id;

	return (
		<div className="space-y-4">
			<div>
				<div className="flex items-center gap-2">
					<h1 className="text-xl font-semibold tracking-tight">Loan Planner</h1>
					{readOnly && (
						<Badge variant="secondary" className="gap-1 text-xs">
							<Lock className="size-3" aria-hidden="true" />
							View only
						</Badge>
					)}
				</div>
				<p className="text-xs text-muted-foreground">
					See when each Loan Account and card balance is paid off, try paying
					extra without changing your data, and compare strategies for paying
					them off together.
				</p>
			</div>

			{error && (
				<p role="alert" className="text-sm text-destructive">
					{error.message}
				</p>
			)}

			{isPending ? (
				<div
					role="status"
					aria-label="Loading loans"
					className="grid grid-cols-1 gap-4 lg:grid-cols-12"
				>
					<Skeleton className="h-64 lg:col-span-4" />
					<Skeleton className="h-80 lg:col-span-8" />
				</div>
			) : selected ? (
				<div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
					<aside
						aria-label="Loans list"
						className={cn(
							"lg:col-span-4",
							mobileShowDetail ? "hidden lg:block" : "block",
						)}
					>
						<Card>
							<CardContent className="divide-y p-0 text-xs">
								<PlannerRailSectionView
									section={planner.section(selected, (itemId) => {
										setSelectedId(itemId);
										setMobileShowDetail(true);
									})}
								/>
							</CardContent>
						</Card>
					</aside>

					<section
						aria-label="Loan Detail"
						className={cn(
							"min-w-0 space-y-4 lg:col-span-8",
							mobileShowDetail ? "block" : "hidden lg:block",
						)}
					>
						<div className="lg:hidden">
							<Button
								type="button"
								size="sm"
								variant="ghost"
								onClick={() => setMobileShowDetail(false)}
								className="h-8 gap-1.5 px-2 text-xs"
							>
								<ArrowLeft className="size-3.5" aria-hidden="true" />
								Back to Loans list
							</Button>
						</div>
						{planner.detail(selected)}
					</section>
				</div>
			) : (
				!error && (
					<NoLoans
						budgetId={budgetId}
						currency={currency}
						readOnly={readOnly}
					/>
				)
			)}
		</div>
	);
}

function NoLoans({
	budgetId,
	currency,
	readOnly,
}: {
	budgetId: string;
	currency: string;
	readOnly: boolean;
}) {
	const amountLocked = useAmountEditsLocked(readOnly);
	return (
		<Card>
			<CardContent className="flex flex-col items-center gap-3 py-12 text-center">
				<div className="flex size-12 items-center justify-center rounded-xl bg-muted">
					<Landmark
						className="size-6 text-muted-foreground"
						aria-hidden="true"
					/>
				</div>
				<div className="space-y-1">
					<h2 className="text-base font-semibold">No Loan Accounts yet</h2>
					<p className="max-w-sm text-xs text-muted-foreground">
						Add a mortgage, auto, student or other loan to see its payoff date
						and Amortization Schedule. Credit cards that carry a balance show
						here too.
					</p>
				</div>
				{!amountLocked ? (
					<AddAccountDialog
						budgetId={budgetId}
						currency={currency}
						defaultType="loan_mortgage"
						triggerLabel="Add Loan Account"
						triggerVariant="default"
						triggerClassName=""
					/>
				) : (
					<p className="text-xs text-muted-foreground">
						{readOnly
							? "An Owner or Editor can add one."
							: "Show amounts to add one."}
					</p>
				)}
			</CardContent>
		</Card>
	);
}

import { Link } from "@tanstack/react-router";
import { BookOpen, Calculator } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
	ACCOUNT_TYPE_LABELS,
	GOAL_LIABILITY_TRACKING_PATH_LABELS,
	GOAL_LIABILITY_TRACKING_PATHS,
	type GoalLiabilityTrackingPath,
	type Month,
} from "@/lib/contracts/common";
import type { GoalLiabilityDto, PayDownGoalDto } from "@/lib/contracts/goals";
import { useFormatAmount } from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";
import { formatGoalMonth } from "./goal-projection-chart";

function trackingSummary({
	trackingPath,
	expenseCategoryName,
}: GoalLiabilityDto): string {
	switch (trackingPath) {
		case "pay_down_goal":
			return "Payments are planned in this Goal, as transfers rather than expenses.";
		case "expense_category":
			return expenseCategoryName
				? `Payments are planned in ${expenseCategoryName}, not in this Goal.`
				: "Payments are planned in an expense Category, not in this Goal. Edit the Goal to name the Category.";
		case "unplanned":
			return "Payments are not planned in this Goal. Category Planned amounts stay as they are.";
	}
}

/** The **Loan Planner** beside the Goal, for the liabilities it lists. */
export interface LiabilityLoanPlanner {
	/** Null while it is still loading which accounts it lists. */
	has: (accountId: string) => boolean | null;
	open: (accountId: string) => void;
}

/**
 * The liabilities linked to a **Pay Down** **Goal**: their terms, the 3-way
 * control for where their payments are planned, and a jump to each account.
 */
export function GoalLiabilities({
	goal,
	currentMonth,
	currency,
	trackingLocked,
	onSetTracking,
	loanPlanner,
}: {
	goal: PayDownGoalDto;
	currentMonth: Month;
	currency: string;
	trackingLocked: boolean;
	onSetTracking: (
		accountId: string,
		trackingPath: GoalLiabilityTrackingPath,
	) => void;
	/** Without one, or for an account it doesn't list, the register opens. */
	loanPlanner?: LiabilityLoanPlanner;
}) {
	const formatAmount = useFormatAmount();
	return (
		<Card>
			<CardHeader className="pb-3">
				<CardTitle className="text-sm">Linked liabilities</CardTitle>
				<p className="text-xs text-muted-foreground">
					Plan each payment in one place. Choosing Pay Down Goal sets the
					Planned of any expense Category that also pays it to 0 from{" "}
					{formatGoalMonth(currentMonth)} onward.
				</p>
			</CardHeader>
			<CardContent>
				<ul className="divide-y">
					{goal.liabilities.map((liability) => (
						<li
							key={liability.accountId}
							aria-label={liability.accountName}
							className="space-y-2 py-3 text-xs first:pt-0 last:pb-0"
						>
							<div className="flex flex-wrap items-start justify-between gap-2">
								<div className="min-w-0">
									<div className="flex flex-wrap items-center gap-1.5 font-medium">
										{liability.accountName}
										<span className="font-normal text-muted-foreground">
											{ACCOUNT_TYPE_LABELS[liability.accountType]}
										</span>
									</div>
									<div className="text-muted-foreground tabular-nums">
										{formatAmount(liability.debtBalance, currency)} owed ·{" "}
										{(liability.aprBasisPoints / 100).toFixed(2)}% APR ·{" "}
										{formatAmount(liability.minimumPayment, currency)}/mo
										minimum
										{liability.monthlyEscrowFees > 0 && (
											<>
												{" "}
												({formatAmount(liability.monthlyEscrowFees, currency)}{" "}
												escrow and fees)
											</>
										)}
									</div>
								</div>
								<LiabilityAccountLink
									budgetId={goal.budgetId}
									accountId={liability.accountId}
									loanPlanner={loanPlanner}
								/>
							</div>
							{liability.ineligibleReason ? (
								<Badge variant="outline">{liability.ineligibleReason}</Badge>
							) : (
								<>
									<fieldset
										aria-label={`Track ${liability.accountName} payments in`}
										className="inline-flex max-w-full flex-wrap gap-0.5 rounded-lg border p-0.5"
									>
										{GOAL_LIABILITY_TRACKING_PATHS.map((path) => {
											const active = path === liability.trackingPath;
											return (
												<Button
													key={path}
													type="button"
													size="xs"
													variant={active ? "default" : "ghost"}
													aria-pressed={active}
													disabled={trackingLocked}
													onClick={() =>
														!active && onSetTracking(liability.accountId, path)
													}
												>
													{GOAL_LIABILITY_TRACKING_PATH_LABELS[path]}
												</Button>
											);
										})}
									</fieldset>
									<p className="text-muted-foreground">
										{trackingSummary(liability)}
									</p>
								</>
							)}
						</li>
					))}
				</ul>
			</CardContent>
		</Card>
	);
}

/** A liability's way into the **Loan Planner**, else into its register. */
function LiabilityAccountLink({
	budgetId,
	accountId,
	loanPlanner,
}: {
	budgetId: string;
	accountId: string;
	loanPlanner?: LiabilityLoanPlanner;
}) {
	const listed = loanPlanner ? loanPlanner.has(accountId) : false;
	if (listed === null) return <Skeleton className="h-7 w-32" />;
	if (loanPlanner && listed) {
		return (
			<Button
				type="button"
				size="sm"
				variant="outline"
				onClick={() => loanPlanner.open(accountId)}
				className="h-7 gap-1 text-xs"
			>
				<Calculator className="size-3.5" aria-hidden="true" />
				Open Loan Planner
			</Button>
		);
	}
	return (
		<Link
			to="/budgets/$budgetId/accounts/$accountId"
			params={{ budgetId, accountId }}
			className={cn(
				buttonVariants({ variant: "outline", size: "sm" }),
				"h-7 gap-1 text-xs",
			)}
		>
			<BookOpen className="size-3.5" aria-hidden="true" />
			Open register
		</Link>
	);
}

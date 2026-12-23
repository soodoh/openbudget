import { useState } from "react";
import { formatGoalMonth } from "@/components/goals/goal-projection-chart";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { useFormatAmount } from "@/lib/hide-amounts";
import type { AmortizationRow } from "@/lib/planning/loan-planner";
import { cn } from "@/lib/utils";

const PREVIEW_MONTHS = 12;
const COLUMNS = [
	["payment", "Payment"],
	["principal", "Principal"],
	["interest", "Interest"],
	["escrow", "Escrow"],
	["endingBalance", "Ending Balance"],
] as const;

/**
 * Keeps **Ending Balance**, the last column, in view when the table is wider
 * than the card. The rule marks where the other columns scroll under it.
 */
const PINNED_COLUMN =
	"last:sticky last:right-0 last:bg-card @max-lg:last:shadow-[inset_1px_0_0_var(--border)]";

/**
 * A debt's payments month by month: the first year, or all of them. `plan` says
 * which payments they are.
 */
export function AmortizationSchedule({
	loanName,
	schedule,
	plan,
	currency,
	showEscrow,
}: {
	loanName: string;
	plan: string;
	schedule: readonly AmortizationRow[];
	currency: string;
	/** False for a debt that can't have escrow or fees. */
	showEscrow: boolean;
}) {
	const formatAmount = useFormatAmount();
	const [showAll, setShowAll] = useState(false);
	const rows = showAll ? schedule : schedule.slice(0, PREVIEW_MONTHS);
	const columns = COLUMNS.filter(([key]) => showEscrow || key !== "escrow");

	return (
		<Card>
			<CardHeader>
				<CardTitle className="text-sm">Amortization Schedule</CardTitle>
				<CardDescription data-testid="schedule-plan" className="text-xs">
					{plan}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-3">
				<div className="@container overflow-x-auto">
					<table className="w-full text-xs tabular-nums">
						<caption className="sr-only">
							Amortization Schedule for {loanName}
						</caption>
						<thead>
							<tr className="border-b text-muted-foreground">
								<th scope="col" className="py-1.5 pr-3 text-left font-medium">
									Month
								</th>
								{columns.map(([key, label]) => (
									<th
										key={key}
										scope="col"
										className={cn(
											"py-1.5 pl-3 text-right font-medium whitespace-nowrap",
											PINNED_COLUMN,
										)}
									>
										{label}
									</th>
								))}
							</tr>
						</thead>
						<tbody>
							{rows.map((row) => (
								<tr key={row.month} className="border-b last:border-0">
									<th
										scope="row"
										className="py-1.5 pr-3 text-left font-normal whitespace-nowrap"
									>
										{formatGoalMonth(row.month)}
									</th>
									{columns.map(([key]) => (
										<td
											key={key}
											className={cn("py-1.5 pl-3 text-right", PINNED_COLUMN)}
										>
											{formatAmount(row[key], currency)}
										</td>
									))}
								</tr>
							))}
						</tbody>
					</table>
				</div>
				{schedule.length > PREVIEW_MONTHS && (
					<Button
						type="button"
						size="sm"
						variant="outline"
						aria-expanded={showAll}
						onClick={() => setShowAll(!showAll)}
					>
						{showAll
							? `Show first ${PREVIEW_MONTHS} months`
							: `Show full schedule (${schedule.length} months)`}
					</Button>
				)}
			</CardContent>
		</Card>
	);
}

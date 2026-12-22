import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import type {
	DoubleCountConflict,
	ResolveDoubleCountInput,
} from "@/lib/contracts/goals";
import { useFormatAmount } from "@/lib/hide-amounts";
import { formatGoalMonth } from "./goal-projection-chart";

/**
 * The **Double-Count Guard**: every liability that both a **Pay Down** **Goal**
 * and an expense **Category** plan this month, with one click to keep either.
 */
export function DoubleCountGuardBanner({
	conflicts,
	currency,
	disabled,
	onResolve,
}: {
	conflicts: DoubleCountConflict[];
	currency: string;
	disabled: boolean;
	onResolve: (
		conflict: DoubleCountConflict,
		resolution: ResolveDoubleCountInput["resolution"],
	) => void;
}) {
	const formatAmount = useFormatAmount();
	if (conflicts.length === 0) return null;
	return (
		<section
			aria-label="Double-Count Guard"
			className="flex items-start gap-2.5 rounded-xl border border-amber-500/50 bg-amber-500/10 p-3.5 text-amber-950 dark:text-amber-100"
		>
			<ShieldAlert
				className="mt-0.5 size-5 shrink-0 text-amber-700 dark:text-amber-300"
				aria-hidden="true"
			/>
			<div className="min-w-0 flex-1 space-y-2">
				<h2 className="text-sm font-semibold">
					Double-Count Guard: planned in both a Pay Down Goal and an expense
					Category
				</h2>
				<ul className="space-y-3">
					{conflicts.map((conflict) => (
						<li
							key={`${conflict.goalId}:${conflict.accountId}`}
							aria-label={conflict.accountName}
							className="flex flex-col gap-2 text-xs sm:flex-row sm:items-center sm:justify-between"
						>
							<p className="leading-relaxed">
								<strong>{conflict.accountName}</strong> is counted twice in{" "}
								{formatGoalMonth(conflict.month)} Left to Budget: in{" "}
								<strong>{conflict.goalName}</strong> and in{" "}
								{conflict.categories
									.map(
										({ categoryName, planned }) =>
											`${categoryName} (${formatAmount(planned, currency)} Planned)`,
									)
									.join(" and ")}
								. Zeroing applies from {formatGoalMonth(conflict.month)} onward.
							</p>
							<div className="flex flex-wrap gap-1.5 sm:shrink-0">
								<Button
									type="button"
									size="sm"
									disabled={disabled}
									onClick={() => onResolve(conflict, "use_pay_down_goal")}
									className="h-7 text-xs"
								>
									Use Pay Down Goal (zero Category)
								</Button>
								<Button
									type="button"
									size="sm"
									variant="outline"
									disabled={disabled}
									onClick={() => onResolve(conflict, "keep_expense_category")}
									className="h-7 text-xs text-foreground"
								>
									Keep Expense Category
								</Button>
							</div>
						</li>
					))}
				</ul>
			</div>
		</section>
	);
}

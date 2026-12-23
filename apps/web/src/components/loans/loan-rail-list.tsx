import { Swords } from "lucide-react";
import { useFormatAmount } from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";
import { formatApr } from "./format-apr";
import { STRATEGY_ARENA_ID } from "./strategy-arena";
import { hasTerms, type PlannerLoan } from "./use-planner-loans";

/**
 * The **Strategy Arena** and each debt's name, APR and balance, one of them
 * selected.
 */
export function LoanRailList({
	loans,
	selectedId,
	onSelect,
	currency,
}: {
	loans: readonly PlannerLoan[];
	selectedId: string | null;
	onSelect: (accountId: string) => void;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	const arenaSelected = selectedId === STRATEGY_ARENA_ID;
	return (
		<div className="space-y-1">
			<button
				type="button"
				onClick={() => onSelect(STRATEGY_ARENA_ID)}
				aria-current={arenaSelected ? "true" : undefined}
				className={rowClass(arenaSelected, "border")}
			>
				<span className="min-w-0">
					<span className="block text-xs font-medium">Strategy Arena</span>
					<span className={subtitleClass(arenaSelected)}>
						Avalanche vs. Snowball
					</span>
				</span>
				<Swords className="size-4 shrink-0" aria-hidden="true" />
			</button>
			{loans.length === 0 && (
				<p className="px-1.5 py-2 text-xs text-muted-foreground">
					No open Loan Accounts or cards carrying a balance.
				</p>
			)}
			{loans.map((loan) => {
				const isSelected = loan.account.id === selectedId;
				return (
					<button
						key={loan.account.id}
						type="button"
						onClick={() => onSelect(loan.account.id)}
						aria-current={isSelected ? "true" : undefined}
						className={rowClass(isSelected)}
					>
						<span className="min-w-0">
							<span className="block truncate text-xs font-medium">
								{loan.account.name}
							</span>
							<span className={subtitleClass(isSelected)}>
								{loan.terms && hasTerms(loan)
									? `${formatApr(loan.terms.aprBasisPoints)} APR`
									: "No terms yet"}
								{loan.debtBalance === 0 && " · Paid off"}
							</span>
						</span>
						<span className="shrink-0 text-xs font-semibold tabular-nums">
							{formatAmount(loan.debtBalance, currency)}
						</span>
					</button>
				);
			})}
		</div>
	);
}

function rowClass(isSelected: boolean, extra?: string): string {
	return cn(
		"flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors",
		extra,
		isSelected ? "bg-primary text-primary-foreground" : "hover:bg-muted/60",
	);
}

function subtitleClass(isSelected: boolean): string {
	return cn(
		"block text-[11px] tabular-nums",
		isSelected ? "text-primary-foreground/80" : "text-muted-foreground",
	);
}

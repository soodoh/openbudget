import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import type { DashboardAccountFamily } from "@/lib/contracts/common";
import type { DashboardAccountsSummaryPayload } from "@/lib/contracts/dashboard";
import { useFormatAmount, useHideAmounts } from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";

const ALWAYS_SHOWN_FAMILIES = new Set<DashboardAccountFamily>([
	"cash",
	"credit_cards",
	"tracking",
]);

export function AccountsSummaryBand({
	payload,
	budgetId,
	currency,
}: {
	payload: DashboardAccountsSummaryPayload;
	budgetId: string;
	currency: string;
}): React.ReactElement {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();

	const visibleFamilies = payload.families.filter(
		(family) =>
			ALWAYS_SHOWN_FAMILIES.has(family.family) || family.accountCount > 0,
	);

	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div>
					<p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
						Open Accounts Total
					</p>
					<p className="font-mono text-2xl font-bold tabular-nums">
						{formatAmount(payload.totalBalance, currency)}
					</p>
					<p className="text-xs text-muted-foreground">
						{payload.openAccountCount} open{" "}
						{payload.openAccountCount === 1 ? "account" : "accounts"}
					</p>
				</div>
				<Link
					to="/budgets/$budgetId/accounts"
					params={{ budgetId }}
					className={buttonVariants({ variant: "outline", size: "sm" })}
				>
					All Accounts <ArrowRight />
				</Link>
			</div>

			<div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
				{visibleFamilies.map((family) => (
					<div
						key={family.family}
						className="rounded-lg border border-border bg-muted/40 p-2.5 text-xs"
					>
						<p className="text-[11px] text-muted-foreground">{family.label}</p>
						<p
							className={cn(
								"mt-0.5 font-mono font-semibold tabular-nums",
								!hideAmounts && family.balance < 0
									? "text-rose-600 dark:text-rose-400"
									: "text-foreground",
							)}
						>
							{formatAmount(family.balance, currency)}
						</p>
						<p className="mt-0.5 text-[11px] text-muted-foreground">
							{family.accountCount}{" "}
							{family.accountCount === 1 ? "account" : "accounts"}
						</p>
					</div>
				))}
			</div>
		</div>
	);
}

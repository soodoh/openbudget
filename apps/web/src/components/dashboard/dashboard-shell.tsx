import { Link } from "@tanstack/react-router";
import { ArrowRight, Settings } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import type { BudgetSummary } from "@/lib/contracts/budget";
import { BUDGET_MODE_LABELS } from "@/lib/contracts/common";

export function DashboardShell({
	budget,
}: {
	budget: BudgetSummary;
}): React.ReactElement {
	return (
		<div className="mx-auto max-w-6xl space-y-5">
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div>
					<div className="flex flex-wrap items-center gap-2">
						<h1 className="text-2xl font-semibold">Dashboard</h1>
						<Badge variant="secondary">{BUDGET_MODE_LABELS[budget.mode]}</Badge>
					</div>
					<p className="text-sm text-muted-foreground">
						Your customizable overview for {budget.name}.
					</p>
				</div>
				<div className="flex flex-wrap gap-2">
					<Link
						to="/budgets/$budgetId/budget"
						params={{ budgetId: budget.id }}
						className={buttonVariants({ variant: "outline", size: "sm" })}
					>
						Open Budget <ArrowRight />
					</Link>
					<Link
						to="/budgets/$budgetId/settings"
						params={{ budgetId: budget.id }}
						className={buttonVariants({ variant: "ghost", size: "sm" })}
					>
						<Settings /> Landing Tab Settings
					</Link>
				</div>
			</div>
			<Card>
				<CardHeader>
					<CardTitle>Focus Stream</CardTitle>
					<CardDescription>
						Customizable Dashboard widgets for {BUDGET_MODE_LABELS[budget.mode]}{" "}
						will appear here.
					</CardDescription>
				</CardHeader>
				<CardContent>
					<p className="text-sm text-muted-foreground">
						You can configure your default landing tab anytime in Budget
						Settings.
					</p>
				</CardContent>
			</Card>
		</div>
	);
}

import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Settings, Upload } from "lucide-react";
import { CreateBudgetDialog } from "@/components/dashboard/create-budget-dialog";
import { MemberAvatarStack } from "@/components/member-avatar";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
	Card,
	CardDescription,
	CardFooter,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { groupBudgets, isSharedBudget } from "@/lib/budget-groups";
import type { BudgetSummary } from "@/lib/contracts/budget";
import { useBudgets } from "@/lib/hooks/use-budgets";

export const Route = createFileRoute("/_authenticated/")({
	component: DashboardPage,
});

function DashboardPage(): React.ReactElement {
	const { data: budgets = [], isPending, isError } = useBudgets();

	return (
		<div className="space-y-6">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div>
					<h1 className="text-2xl font-semibold">Budgets</h1>
					<p className="text-sm text-muted-foreground">
						Open a budget to plan, track, and review your spending.
					</p>
				</div>
				<div className="flex flex-wrap gap-2">
					<Link
						to="/budgets/import"
						className={buttonVariants({ variant: "outline" })}
					>
						<Upload /> Import Budget
					</Link>
					<CreateBudgetDialog />
				</div>
			</div>
			{isPending ? (
				<div role="status" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
					<span className="sr-only">Loading budgets</span>
					{[1, 2, 3].map((key) => (
						<Card key={key}>
							<CardHeader>
								<Skeleton className="h-5 w-2/3" />
								<Skeleton className="h-4 w-1/3" />
							</CardHeader>
							<CardFooter>
								<Skeleton className="h-8 w-32" />
							</CardFooter>
						</Card>
					))}
				</div>
			) : isError ? (
				<p role="alert" className="text-destructive">
					Unable to load budgets.
				</p>
			) : budgets.length ? (
				<div className="space-y-6">
					{budgetSections(budgets).map(({ label, items }) => (
						<section key={label} aria-label={`${label} budgets`}>
							<h2 className="mb-3 text-sm font-medium uppercase tracking-wide text-muted-foreground">
								{label}
							</h2>
							<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
								{items.map((budget) => (
									<BudgetCard key={budget.id} budget={budget} />
								))}
							</div>
						</section>
					))}
				</div>
			) : (
				<Card>
					<CardHeader className="py-6 text-center">
						<CardTitle>No budgets yet</CardTitle>
						<CardDescription>
							Create your first budget to get started with envelope budgeting.
						</CardDescription>
					</CardHeader>
				</Card>
			)}
		</div>
	);
}

function budgetSections(budgets: readonly BudgetSummary[]) {
	const { personal, shared } = groupBudgets(budgets);
	return [
		{ label: "Personal", items: personal },
		{ label: "Shared", items: shared },
	].filter(({ items }) => items.length > 0);
}

function BudgetCard({ budget }: { budget: BudgetSummary }): React.ReactElement {
	return (
		<Card>
			<CardHeader>
				<CardTitle className="break-words">{budget.name}</CardTitle>
				<CardDescription className="flex items-center gap-2 capitalize">
					<Badge variant="secondary">{budget.currency}</Badge>
					{budget.role}
					{isSharedBudget(budget) && budget.members && (
						<MemberAvatarStack members={budget.members} />
					)}
				</CardDescription>
			</CardHeader>
			<CardFooter className="mt-auto flex-wrap gap-2">
				<Link
					to="/budgets/$budgetId"
					params={{ budgetId: budget.id }}
					aria-label={`Open Budget: ${budget.name}`}
					className={buttonVariants()}
				>
					Open Budget <ArrowRight />
				</Link>
				<Link
					to="/budgets/$budgetId/settings"
					params={{ budgetId: budget.id }}
					aria-label={`Settings: ${budget.name}`}
					className={buttonVariants({ variant: "ghost" })}
				>
					<Settings /> Settings
				</Link>
			</CardFooter>
		</Card>
	);
}

import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { AddAccountDialog } from "@/components/navigation/add-account-dialog";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
	SidebarGroup,
	SidebarGroupContent,
	SidebarGroupLabel,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
	useSidebar,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import type { BudgetSummary } from "@/lib/contracts/budget";
import type { AccountSummary } from "@/lib/contracts/ledger";
import { useAmountEditsLocked, useFormatAmount } from "@/lib/hide-amounts";

export function SidebarAccounts({
	budget,
	accounts,
	accountId,
	loading,
	error,
}: {
	budget: BudgetSummary;
	accounts: AccountSummary[];
	accountId?: string;
	loading: boolean;
	error: boolean;
}) {
	const amountLocked = useAmountEditsLocked(budget.role === "viewer");
	const groups = [
		{
			title: "Budget Accounts",
			accounts: accounts.filter(
				(account) => account.onBudget && !account.closed,
			),
		},
		{
			title: "Tracking Accounts",
			accounts: accounts.filter(
				(account) => !account.onBudget && !account.closed,
			),
		},
		{
			title: "Closed Accounts",
			accounts: accounts.filter((account) => account.closed),
			collapsible: true,
		},
	];

	return (
		<div className="border-t border-sidebar-border group-data-[collapsible=icon]:hidden">
			{loading ? (
				<div role="status" className="space-y-2 p-3">
					<span className="sr-only">Loading accounts</span>
					<Skeleton className="h-4 w-2/3" />
					<Skeleton className="h-4 w-full" />
				</div>
			) : error ? (
				<p role="alert" className="p-3 text-sm text-destructive">
					Unable to load accounts.
				</p>
			) : (
				groups.map((group) => (
					<AccountGroup
						key={group.title}
						{...group}
						budget={budget}
						accountId={accountId}
					/>
				))
			)}
			{!amountLocked && (
				<div className="px-2 pb-2">
					<AddAccountDialog budgetId={budget.id} currency={budget.currency} />
				</div>
			)}
		</div>
	);
}

function AccountGroup({
	title,
	budget,
	accounts,
	accountId,
	collapsible,
}: {
	title: string;
	budget: BudgetSummary;
	accounts: AccountSummary[];
	accountId?: string;
	collapsible?: boolean;
}) {
	const { setOpenMobile } = useSidebar();
	const formatAmount = useFormatAmount();
	const total = accounts.reduce(
		(sum, account) => sum + account.workingBalance,
		0,
	);
	const heading = (
		<>
			<span>{title}</span>
			<span className="ml-auto tabular-nums">
				{formatAmount(total, budget.currency)}
			</span>
		</>
	);
	const body = (
		<SidebarGroupContent>
			{accounts.length ? (
				<SidebarMenu aria-label={title}>
					{accounts.map((account) => (
						<SidebarMenuItem key={account.id}>
							<SidebarMenuButton
								isActive={accountId === account.id}
								render={
									<Link
										to="/budgets/$budgetId/accounts/$accountId"
										params={{ budgetId: budget.id, accountId: account.id }}
										activeOptions={{ exact: true }}
									/>
								}
								onClick={() => setOpenMobile(false)}
							>
								<span className="min-w-0 flex-1 truncate">{account.name}</span>
								<span className="ml-auto shrink-0 tabular-nums">
									{formatAmount(account.workingBalance, budget.currency)}
								</span>
							</SidebarMenuButton>
						</SidebarMenuItem>
					))}
				</SidebarMenu>
			) : (
				<p className="px-2 pb-1 text-xs text-muted-foreground">No accounts</p>
			)}
		</SidebarGroupContent>
	);

	return (
		<SidebarGroup className="py-1">
			{collapsible ? (
				<Collapsible
					defaultOpen={accounts.some((account) => account.id === accountId)}
				>
					<SidebarGroupLabel
						render={
							<CollapsibleTrigger className="group/closed w-full gap-1.5 hover:bg-sidebar-accent" />
						}
					>
						<ChevronRight className="transition-transform group-aria-expanded/closed:rotate-90" />
						{heading}
					</SidebarGroupLabel>
					<CollapsibleContent>{body}</CollapsibleContent>
				</Collapsible>
			) : (
				<>
					<SidebarGroupLabel>{heading}</SidebarGroupLabel>
					{body}
				</>
			)}
		</SidebarGroup>
	);
}

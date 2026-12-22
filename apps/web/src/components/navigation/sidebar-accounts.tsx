import { Link } from "@tanstack/react-router";
import { ChevronRight, Star } from "lucide-react";
import { useState } from "react";
import {
	groupByMemberAttribution,
	MemberAttributionBadge,
	MemberAttributionFilterSelect,
	MemberAttributionGroupButton,
} from "@/components/member-attribution-controls";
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
	SidebarMenuAction,
	SidebarMenuButton,
	SidebarMenuItem,
	useSidebar,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { showsAttribution } from "@/lib/budget-groups";
import type { BudgetSummary } from "@/lib/contracts/budget";
import {
	isInvestmentAccountType,
	isLoanAccountType,
	SHARED_ATTRIBUTION_FILTER,
} from "@/lib/contracts/common";
import type { AccountSummary } from "@/lib/contracts/ledger";
import type { SetStarredAccountInput } from "@/lib/contracts/starred-accounts";
import { useAmountEditsLocked, useFormatAmount } from "@/lib/hide-amounts";
import { useStarredAccounts } from "@/lib/hooks/use-starred-accounts";

type AccountSection = {
	title: string;
	accounts: AccountSummary[];
	collapse?: { defaultOpen: boolean };
	showTotal?: boolean;
};

type StarControls = {
	ids: Set<string>;
	saving: boolean;
	setStarred: (input: SetStarredAccountInput) => void;
};

export function SidebarAccounts({
	userId,
	budget,
	accounts,
	accountId,
	loading,
	error,
}: {
	userId: string;
	budget: BudgetSummary;
	accounts: AccountSummary[];
	accountId?: string;
	loading: boolean;
	error: boolean;
}) {
	const amountLocked = useAmountEditsLocked(budget.role === "viewer");
	const { stars, setStarred } = useStarredAccounts(userId, budget.id);
	const starControls = stars.data && {
		ids: new Set(stars.data),
		saving: setStarred.isPending,
		setStarred: setStarred.mutate,
	};
	const attribution = showsAttribution(budget) ? (budget.members ?? []) : null;
	const [attributionFilter, setAttributionFilter] = useState("");
	const [groupByAttribution, setGroupByAttribution] = useState(false);
	// Member Attribution slices the list; Budget-wide totals stay on the Budget.
	const visibleAccounts = attributionFilter
		? accounts.filter((account) =>
				attributionFilter === SHARED_ATTRIBUTION_FILTER
					? !account.attributedUserId
					: account.attributedUserId === attributionFilter,
			)
		: accounts;
	const starred = visibleAccounts.filter((account) =>
		starControls?.ids.has(account.id),
	);
	const closedSection: AccountSection = {
		title: "Closed Accounts",
		accounts: visibleAccounts.filter((account) => account.closed),
		collapse: {
			defaultOpen: accounts.some(
				(account) => account.closed && account.id === accountId,
			),
		},
	};
	const openAccounts = visibleAccounts.filter((account) => !account.closed);
	const loans = openAccounts.filter((account) =>
		isLoanAccountType(account.type),
	);
	const groups: AccountSection[] =
		groupByAttribution && attribution
			? [
					...groupByMemberAttribution(
						openAccounts,
						attribution,
						(account) => account.attributedUserId,
					).map((section) => ({
						title: section.label,
						accounts: section.items,
					})),
					closedSection,
				]
			: [
					{
						title: "Budget Accounts",
						accounts: openAccounts.filter((account) => account.onBudget),
					},
					{
						title: "Investment Accounts",
						accounts: openAccounts.filter((account) =>
							isInvestmentAccountType(account.type),
						),
					},
					// Only Budgets with loans show the group, like the Dashboard's
					// Loans family.
					...(loans.length > 0
						? [{ title: "Loan Accounts", accounts: loans }]
						: []),
					{
						title: "Tracking Accounts",
						accounts: openAccounts.filter(
							(account) =>
								!account.onBudget &&
								!isInvestmentAccountType(account.type) &&
								!isLoanAccountType(account.type),
						),
					},
					closedSection,
				];
	if (starred.length) {
		groups.unshift({
			title: "Starred",
			accounts: starred,
			collapse: { defaultOpen: true },
			showTotal: false,
		});
	}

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
				<>
					{attribution && (
						<div className="flex items-center gap-1.5 px-3 pt-2">
							<MemberAttributionFilterSelect
								ariaLabel="Filter accounts by Member Attribution"
								members={attribution}
								value={attributionFilter}
								onChange={setAttributionFilter}
								className="min-w-0 flex-1 bg-sidebar"
							/>
							<MemberAttributionGroupButton
								ariaLabel="Group accounts by Member Attribution"
								active={groupByAttribution}
								onToggle={() => setGroupByAttribution((prev) => !prev)}
								compact
								className="size-7 shrink-0"
							/>
						</div>
					)}
					{groups.map((group) => (
						<AccountGroup
							key={group.title}
							{...group}
							budget={budget}
							accountId={accountId}
							starControls={starControls}
						/>
					))}
				</>
			)}
			{(stars.isError || setStarred.isError) && (
				<p role="alert" className="px-3 pb-2 text-sm text-destructive">
					{stars.isError
						? "Unable to load Starred Accounts."
						: "Unable to save Starred Accounts."}
				</p>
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
	collapse,
	showTotal = true,
	starControls,
}: AccountSection & {
	budget: BudgetSummary;
	accountId?: string;
	starControls?: StarControls;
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
			{showTotal && (
				<span className="ml-auto tabular-nums">
					{formatAmount(total, budget.currency)}
				</span>
			)}
		</>
	);
	const body = (
		<SidebarGroupContent>
			{accounts.length ? (
				<SidebarMenu aria-label={title}>
					{accounts.map((account) => {
						const starred = starControls?.ids.has(account.id) ?? false;
						const starLabel = `${starred ? "Unstar" : "Star"} ${account.name}`;
						return (
							<SidebarMenuItem key={account.id}>
								<SidebarMenuButton
									isActive={accountId === account.id}
									render={
										isInvestmentAccountType(account.type) ? (
											<Link
												to="/budgets/$budgetId/investments/$accountId"
												params={{ budgetId: budget.id, accountId: account.id }}
												activeOptions={{ exact: true }}
											/>
										) : (
											<Link
												to="/budgets/$budgetId/accounts/$accountId"
												params={{ budgetId: budget.id, accountId: account.id }}
												activeOptions={{ exact: true }}
											/>
										)
									}
									onClick={() => setOpenMobile(false)}
								>
									{showsAttribution(budget) && (
										<MemberAttributionBadge
											members={budget.members ?? []}
											userId={account.attributedUserId ?? null}
											className="text-[10px]"
										/>
									)}
									<span className="min-w-0 flex-1 truncate">
										{account.name}
									</span>
									<span className="ml-auto shrink-0 tabular-nums">
										{formatAmount(account.workingBalance, budget.currency)}
									</span>
								</SidebarMenuButton>
								{starControls && (
									<SidebarMenuAction
										type="button"
										aria-label={starLabel}
										title={starLabel}
										disabled={starControls.saving}
										onClick={() =>
											starControls.setStarred({
												accountId: account.id,
												starred: !starred,
											})
										}
									>
										<Star
											aria-hidden="true"
											fill={starred ? "currentColor" : "none"}
										/>
									</SidebarMenuAction>
								)}
							</SidebarMenuItem>
						);
					})}
				</SidebarMenu>
			) : (
				<p className="px-2 pb-1 text-xs text-muted-foreground">No accounts</p>
			)}
		</SidebarGroupContent>
	);

	return (
		<SidebarGroup className="py-1">
			{collapse ? (
				<Collapsible defaultOpen={collapse.defaultOpen}>
					<SidebarGroupLabel
						render={
							<CollapsibleTrigger className="group/accounts w-full gap-1.5 hover:bg-sidebar-accent" />
						}
					>
						<ChevronRight className="transition-transform group-aria-expanded/accounts:rotate-90" />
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

import { CreditCard, Link2, Search, Unlink } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
	type Day,
	GOAL_LINK_KIND_LABELS,
	type Minor,
} from "@/lib/contracts/common";
import {
	type GoalLink,
	goalLinkOf,
	type SaveUpGoalDto,
} from "@/lib/contracts/goals";
import type { AccountSummary, TransactionDto } from "@/lib/contracts/ledger";
import { useFormatAmount } from "@/lib/hide-amounts";
import { useAccounts } from "@/lib/hooks/use-accounts";
import {
	mergeTransactionPages,
	useBulkTransactionAction,
	useTransactionPages,
} from "@/lib/hooks/use-transactions";
import { formatGoalMonth } from "./goal-projection-chart";

/** An unsplit transaction or one split line: what a Goal link attaches to. */
interface GoalLine {
	key: string;
	transactionId: string;
	splitId: string | null;
	date: Day;
	label: string;
	detail: string;
	accountId: string;
	accountName: string;
	amount: Minor;
	link: GoalLink | null;
}

function goalLines(transactions: readonly TransactionDto[]): GoalLine[] {
	return transactions.flatMap((tx): GoalLine[] => {
		const shared = {
			transactionId: tx.id,
			date: tx.date,
			label:
				tx.payeeName ?? (tx.transferTransactionId ? "Transfer" : "No Payee"),
			accountId: tx.accountId,
			accountName: tx.accountName,
		};
		if (tx.splits.length === 0) {
			return [
				{
					...shared,
					key: tx.id,
					splitId: null,
					detail: tx.categoryName ?? "",
					amount: tx.amount,
					link: goalLinkOf(tx),
				},
			];
		}
		return tx.splits.map((line) => ({
			...shared,
			key: line.id,
			splitId: line.id,
			detail: ["Split line", line.categoryName, line.memo]
				.filter(Boolean)
				.join(" · "),
			amount: line.amount,
			link: goalLinkOf(line),
		}));
	});
}

/**
 * The **Save Up** canvas's **Spend from Goal & Contributions** list: what is
 * linked to the Goal, and recent unlinked activity to link with one click.
 */
export function GoalTransactions({
	goal,
	currency,
	readOnly,
}: {
	goal: SaveUpGoalDto;
	currency: string;
	readOnly: boolean;
}) {
	const { budgetId } = goal;
	const [search, setSearch] = useState("");
	const [linkError, setLinkError] = useState<string | null>(null);
	const { data: accounts = [] } = useAccounts(budgetId);
	const accountById = useMemo(
		() => new Map(accounts.map((account) => [account.id, account])),
		[accounts],
	);
	const linkedPages = useTransactionPages(budgetId, { goalId: goal.id });
	const recentPages = useTransactionPages(
		budgetId,
		{
			entryKind: "normal",
			isHidden: false,
			...(search.trim() ? { search: search.trim() } : {}),
		},
		!goal.isArchived,
	);
	const setLink = useBulkTransactionAction(budgetId);

	const linked = goalLines(
		mergeTransactionPages(linkedPages.data?.pages),
	).filter(({ link }) => link?.goalId === goal.id);
	const unlinked = goalLines(
		mergeTransactionPages(recentPages.data?.pages),
	).filter(({ link, amount }) => link === null && amount !== 0);
	const loadError = linkedPages.error ?? recentPages.error;

	function changeLink(line: GoalLine, link: GoalLink | null) {
		setLinkError(null);
		setLink.mutate(
			{
				action: "set_goal_link",
				transactionIds: [line.transactionId],
				...(line.splitId ? { splitIds: [line.splitId] } : {}),
				goalId: link?.goalId ?? null,
				goalLinkKind: link?.goalLinkKind ?? null,
			},
			{
				onError: (err) =>
					setLinkError(
						err instanceof Error ? err.message : "Could not change Goal link",
					),
			},
		);
	}

	const rowProps = (line: GoalLine) => ({
		line,
		account: accountById.get(line.accountId),
		currency,
		disabled:
			readOnly ||
			setLink.isPending ||
			accountById.get(line.accountId)?.closed !== false,
	});

	return (
		<Card>
			<CardHeader className="pb-2">
				<CardTitle className="text-sm">
					<h2>Spend from Goal &amp; Contributions</h2>
				</CardTitle>
				<p className="text-xs text-muted-foreground">
					Spend from Goal lowers Net Funded and stays out of monthly Actual.
					Contributions add to Net Funded.
				</p>
			</CardHeader>
			<CardContent className="space-y-4 text-xs">
				{(linkError ?? loadError) && (
					<p role="alert" className="text-destructive">
						{linkError ?? loadError?.message}
					</p>
				)}

				<section aria-label="Linked transactions" className="space-y-2">
					{linkedPages.isPending ? (
						<p className="text-muted-foreground">Loading transactions…</p>
					) : linked.length === 0 ? (
						<p className="text-muted-foreground">
							Nothing is linked to this Goal yet.
						</p>
					) : (
						<ul className="divide-y rounded-lg border">
							{linked.map((line) => (
								<GoalLineRow key={line.key} {...rowProps(line)}>
									{(button) => (
										<Button
											{...button}
											variant="secondary"
											aria-label={`Unlink ${line.label}`}
											onClick={() => changeLink(line, null)}
										>
											<Unlink className="size-3" aria-hidden="true" />
											Unlink
										</Button>
									)}
								</GoalLineRow>
							))}
						</ul>
					)}
					<LoadMore label="Load more linked transactions" pages={linkedPages} />
				</section>

				{!goal.isArchived && (
					<section aria-label="Unlinked transactions" className="space-y-2">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<h3 className="font-medium">Recent unlinked transactions</h3>
							<div className="relative w-full sm:w-56">
								<Search
									className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
									aria-hidden="true"
								/>
								<Input
									type="search"
									aria-label="Search transactions to link"
									placeholder="Search transactions..."
									value={search}
									onChange={(event) => setSearch(event.target.value)}
									className="h-8 pl-7 text-xs"
								/>
							</div>
						</div>
						{recentPages.isPending ? (
							<p className="text-muted-foreground">Loading transactions…</p>
						) : unlinked.length === 0 ? (
							<p className="text-muted-foreground">
								No unlinked transactions to show.
							</p>
						) : (
							<ul className="max-h-96 divide-y overflow-y-auto rounded-lg border">
								{unlinked.map((line) => {
									const [goalLinkKind, action] =
										line.amount < 0
											? ([
													"spend_from_goal",
													GOAL_LINK_KIND_LABELS.spend_from_goal,
												] as const)
											: (["contribution", "Credit Goal"] as const);
									return (
										<GoalLineRow key={line.key} {...rowProps(line)}>
											{(button) => (
												<Button
													{...button}
													variant="outline"
													aria-label={`${action}: ${line.label}`}
													onClick={() =>
														changeLink(line, { goalId: goal.id, goalLinkKind })
													}
												>
													<Link2 className="size-3" aria-hidden="true" />
													{action}
												</Button>
											)}
										</GoalLineRow>
									);
								})}
							</ul>
						)}
						<LoadMore label="Load more transactions" pages={recentPages} />
					</section>
				)}
			</CardContent>
		</Card>
	);
}

const ROW_BUTTON = {
	type: "button",
	size: "sm",
	className: "h-7 gap-1 px-2 text-[11px]",
} as const;

function GoalLineRow({
	line,
	account,
	currency,
	disabled,
	children,
}: {
	line: GoalLine;
	account: AccountSummary | undefined;
	currency: string;
	disabled: boolean;
	children: (
		button: typeof ROW_BUTTON & { disabled: boolean },
	) => React.ReactNode;
}) {
	const formatAmount = useFormatAmount();
	const isSpend = line.link?.goalLinkKind === "spend_from_goal";
	return (
		<li
			data-testid={`goal-line-${line.key}`}
			className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
		>
			<div className="min-w-0 flex-1 basis-52 space-y-0.5">
				<div className="flex flex-wrap items-center gap-1.5 font-medium">
					{line.label}
					{line.link && (
						<Badge variant="outline" className="h-4 px-1.5 text-[10px]">
							{GOAL_LINK_KIND_LABELS[line.link.goalLinkKind]}
						</Badge>
					)}
				</div>
				<div className="text-[11px] text-muted-foreground">
					{[line.date, line.accountName, line.detail]
						.filter(Boolean)
						.join(" · ")}
				</div>
				{isSpend && account?.type === "credit_card" && (
					<p className="flex items-start gap-1 text-[11px] text-amber-800 dark:text-amber-300">
						<CreditCard className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
						<span>
							Credit card purchase, left out of{" "}
							{formatGoalMonth(line.date.slice(0, 7))} Actual. Reimburse{" "}
							{line.accountName} from this Goal's savings; don't link that
							transfer too.
						</span>
					</p>
				)}
			</div>
			<div className="flex items-center gap-2">
				<span className="font-semibold tabular-nums">
					{formatAmount(line.amount, currency)}
				</span>
				{children({ ...ROW_BUTTON, disabled })}
			</div>
		</li>
	);
}

function LoadMore({
	label,
	pages,
}: {
	label: string;
	pages: ReturnType<typeof useTransactionPages>;
}) {
	if (!pages.hasNextPage) return null;
	return (
		<Button
			type="button"
			size="sm"
			variant="outline"
			aria-label={label}
			disabled={pages.isFetchingNextPage}
			onClick={() => void pages.fetchNextPage()}
			className="h-7 text-[11px]"
		>
			{pages.isFetchingNextPage ? "Loading..." : "Load More"}
		</Button>
	);
}

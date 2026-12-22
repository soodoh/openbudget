import { useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
	Sheet,
	SheetContent,
	SheetHeader,
	SheetTitle,
	SheetTrigger,
} from "@/components/ui/sheet";
import type { BudgetMoveKind } from "@/lib/contracts/common";
import { useFormatAmount } from "@/lib/hide-amounts";
import { useRecentMoves } from "@/lib/hooks/use-recent-moves";
import { formatMonth } from "./month-navigator";

const kindLabels: Record<BudgetMoveKind, string> = {
	assign: "Assigned edit",
	move: "Move Money",
	auto_assign: "Auto-Assign",
};

const moveTimestamp = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeStyle: "short",
});

function endpointName(id: string | null, name: string | null): string {
	return id === null ? "Ready to Assign" : (name ?? "Deleted Category");
}

function RecentMovesList({
	budgetId,
	categoryId,
	currency,
}: {
	budgetId: string;
	categoryId?: string;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	const { data, isPending, error, refetch } = useRecentMoves(
		budgetId,
		categoryId,
	);
	if (isPending) return <p role="status">Loading moves…</p>;
	if (!data)
		return (
			<div className="space-y-2">
				<p role="alert">{error?.message}</p>
				<Button variant="outline" size="sm" onClick={() => void refetch()}>
					Try Again
				</Button>
			</div>
		);
	if (data.length === 0)
		return <p className="text-muted-foreground">No moves yet.</p>;

	return (
		<ul className="space-y-3">
			{data.map((batch) => (
				<li key={batch.batchId}>
					<article
						aria-label={kindLabels[batch.kind]}
						className="space-y-2 rounded-lg border p-3"
					>
						<div className="flex items-start gap-2">
							<Avatar size="sm">
								{batch.actorImage ? (
									<AvatarImage src={batch.actorImage} alt="" />
								) : null}
								<AvatarFallback aria-hidden="true">
									{batch.actorNameSnapshot
										.trim()
										.split(/\s+/)
										.slice(0, 2)
										.map((word) => word[0])
										.join("")
										.toUpperCase()}
								</AvatarFallback>
							</Avatar>
							<div className="min-w-0">
								<p className="break-words font-medium">
									{batch.actorNameSnapshot}
								</p>
								<time
									className="text-xs text-muted-foreground"
									dateTime={batch.createdAt}
								>
									{moveTimestamp.format(new Date(batch.createdAt))}
								</time>
								{batch.sourceTokenName === null ? null : (
									<p className="break-words text-xs text-muted-foreground">
										via {batch.sourceTokenName}
									</p>
								)}
							</div>
						</div>
						<p className="text-xs font-medium">
							{kindLabels[batch.kind]} · {formatMonth(batch.month)}
						</p>
						<ul className="space-y-2">
							{batch.moves.map((move) => (
								<li
									key={move.id}
									className="flex flex-wrap justify-between gap-x-2"
								>
									<span className="break-words">
										{endpointName(
											move.sourceCategoryId,
											move.sourceCategoryName,
										)}{" "}
										<span aria-hidden="true">→</span>
										<span className="sr-only">to</span>{" "}
										{endpointName(
											move.targetCategoryId,
											move.targetCategoryName,
										)}
									</span>
									<span className="font-medium tabular-nums">
										{formatAmount(move.amount, currency)}
									</span>
								</li>
							))}
						</ul>
					</article>
				</li>
			))}
		</ul>
	);
}

export function RecentMovesDrawer({
	budgetId,
	currency,
}: {
	budgetId: string;
	currency: string;
}) {
	const [open, setOpen] = useState(false);
	return (
		<Sheet open={open} onOpenChange={setOpen}>
			<SheetTrigger
				render={
					<Button variant="outline" size="sm">
						Recent Moves
					</Button>
				}
			/>
			<SheetContent>
				<SheetHeader>
					<SheetTitle>Recent Moves</SheetTitle>
				</SheetHeader>
				<div className="min-h-0 overflow-auto px-4 pb-4">
					{open ? (
						<RecentMovesList budgetId={budgetId} currency={currency} />
					) : null}
				</div>
			</SheetContent>
		</Sheet>
	);
}

export function CategoryMoveHistory({
	budgetId,
	categoryId,
	currency,
}: {
	budgetId: string;
	categoryId: string;
	currency: string;
}) {
	return (
		<section aria-label="Move History" className="space-y-2">
			<h4 className="font-medium">Move History</h4>
			<RecentMovesList
				budgetId={budgetId}
				categoryId={categoryId}
				currency={currency}
			/>
		</section>
	);
}

import { InfoIcon } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import {
	AUTO_ASSIGN_STRATEGIES,
	AUTO_ASSIGN_STRATEGY_LABELS,
} from "@/lib/contracts/common";
import type {
	AutoAssignApplyInput,
	AutoAssignPreview,
} from "@/lib/contracts/planning";
import { useAmountEditsLocked, useFormatAmount } from "@/lib/hide-amounts";
import { useAutoAssignPreview } from "@/lib/hooks/use-auto-assign";

export function AutoAssign({
	budgetId,
	month,
	categoryIds,
	limitToReadyToAssign,
	currency,
	readOnly,
	pending,
	onApply,
	onError,
}: {
	budgetId: string;
	month: string;
	categoryIds?: string[];
	limitToReadyToAssign: boolean;
	currency: string;
	readOnly: boolean;
	pending: boolean;
	onApply: (input: AutoAssignApplyInput) => Promise<boolean>;
	onError: (error: Error) => void;
}) {
	const amountLocked = useAmountEditsLocked(readOnly);
	const formatAmount = useFormatAmount();
	const previewMutation = useAutoAssignPreview(budgetId);
	const [preview, setPreview] = useState<AutoAssignPreview | null>(null);
	return (
		<section aria-label="Auto-Assign" className="space-y-2">
			<h4 className="font-medium">Auto-Assign</h4>
			<div className="flex flex-wrap gap-1.5">
				{AUTO_ASSIGN_STRATEGIES.map((strategy) => (
					<Button
						key={strategy}
						variant="outline"
						size="xs"
						disabled={pending || previewMutation.isPending}
						onClick={() => {
							void previewMutation
								.mutateAsync({
									month,
									strategy,
									categoryIds,
									...(limitToReadyToAssign
										? { limitToReadyToAssign: true }
										: {}),
								})
								.then(setPreview)
								.catch(onError);
						}}
					>
						{AUTO_ASSIGN_STRATEGY_LABELS[strategy]}
					</Button>
				))}
			</div>
			<Dialog
				open={preview !== null}
				onOpenChange={(open) => {
					if (!open && !pending) setPreview(null);
				}}
			>
				<DialogContent>
					<DialogHeader>
						<div className="flex items-center gap-1">
							<DialogTitle>Review Auto-Assign</DialogTitle>
							{preview?.strategy === "underfunded" && (
								<UnderfundedPriorityTooltip />
							)}
						</div>
						<DialogDescription>
							{preview
								? `${AUTO_ASSIGN_STRATEGY_LABELS[preview.strategy]} · Ready to Assign change: ${formatAmount(preview.readyToAssignChange, currency)}`
								: "Review changes before applying."}
						</DialogDescription>
					</DialogHeader>
					{preview &&
						(preview.items.length > 0 ? (
							<ul className="max-h-64 space-y-1 overflow-auto text-sm">
								{preview.items.map((item) => (
									<li
										key={item.categoryId}
										className="flex justify-between gap-2"
									>
										<span>{item.categoryName}</span>
										<span className="shrink-0 tabular-nums">
											{formatAmount(item.before, currency)} →{" "}
											{formatAmount(item.after, currency)}
										</span>
									</li>
								))}
							</ul>
						) : (
							<p className="text-sm text-muted-foreground">
								There are no changes to apply.
							</p>
						))}
					<DialogFooter>
						<Button
							variant="outline"
							disabled={pending}
							onClick={() => setPreview(null)}
						>
							Cancel
						</Button>
						{!amountLocked && (
							<Button
								disabled={pending || !preview?.items.length}
								onClick={async () => {
									if (!preview) return;
									await onApply({
										month: preview.month,
										changes: preview.items.map(
											({ categoryId, before, after }) => ({
												categoryId,
												before,
												after,
											}),
										),
										...(preview.strategy === "reduce_overfunding"
											? { strategy: preview.strategy }
											: {}),
									});
									setPreview(null);
								}}
							>
								{pending ? "Applying…" : "Apply Auto-Assign"}
							</Button>
						)}
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</section>
	);
}

function UnderfundedPriorityTooltip() {
	const tooltipId = useId();
	return (
		<Tooltip>
			<TooltipTrigger
				aria-describedby={tooltipId}
				render={
					<Button
						variant="ghost"
						size="icon-xs"
						aria-label="Underfunded priority order"
					/>
				}
			>
				<InfoIcon aria-hidden="true" />
			</TooltipTrigger>
			<TooltipContent role="tooltip" id={tooltipId} className="block">
				<ol className="list-decimal space-y-1 pl-4">
					<li>Overspent Categories and their Targets</li>
					<li>
						Scheduled Transactions and Targets with a specific due date,
						earliest first
					</li>
					<li>End-of-month Targets</li>
					<li>Future dated Targets, earliest first</li>
					<li>Credit Card payoff Targets and active underfunding alerts</li>
					<li>Break ties by the budget grid’s top-to-bottom order</li>
				</ol>
				<p className="mt-2">
					Budget-wide funding and Focused Views are limited to Ready to Assign.
					Selected Categories can be funded beyond that amount.
				</p>
			</TooltipContent>
		</Tooltip>
	);
}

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
import type {
	AutoAssignApplyInput,
	AutoAssignPreview,
	AutoAssignStrategy,
} from "@/lib/contracts/planning";
import { formatCurrency } from "@/lib/currency";
import { useAutoAssignPreview } from "@/lib/hooks/use-auto-assign";

const strategyLabels = {
	underfunded: "Underfunded",
	reduce_overfunding: "Reduce Overfunding",
	assigned_last_month: "Assigned Last Month",
	spent_last_month: "Spent Last Month",
	average_assigned: "Average Assigned",
	average_spent: "Average Spent",
	reset_assigned: "Reset Assigned",
	reset_available: "Reset Available",
} satisfies Record<AutoAssignStrategy, string>;

export function AutoAssign({
	budgetId,
	month,
	categoryIds,
	currency,
	readOnly,
	pending,
	onApply,
	onError,
}: {
	budgetId: string;
	month: string;
	categoryIds?: string[];
	currency: string;
	readOnly: boolean;
	pending: boolean;
	onApply: (input: AutoAssignApplyInput) => Promise<boolean>;
	onError: (error: Error) => void;
}) {
	const previewMutation = useAutoAssignPreview(budgetId);
	const [preview, setPreview] = useState<AutoAssignPreview | null>(null);
	const changeLabel =
		preview?.strategy === "reduce_overfunding"
			? `Return to Ready to Assign: ${formatCurrency(Math.abs(preview.totalChange), currency)}`
			: preview &&
				`Net assignment change: ${formatCurrency(preview.totalChange, currency)}`;
	return (
		<section aria-label="Auto-Assign" className="space-y-2">
			<h4 className="font-medium">Auto-Assign</h4>
			<div className="flex flex-wrap gap-1.5">
				{(Object.entries(strategyLabels) as [AutoAssignStrategy, string][]).map(
					([strategy, name]) => (
						<Button
							key={strategy}
							variant="outline"
							size="xs"
							disabled={pending || previewMutation.isPending}
							onClick={() => {
								void previewMutation
									.mutateAsync({ month, strategy, categoryIds })
									.then(setPreview)
									.catch(onError);
							}}
						>
							{name}
						</Button>
					),
				)}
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
								? `${strategyLabels[preview.strategy]} · ${changeLabel}`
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
											{formatCurrency(item.before, currency)} →{" "}
											{formatCurrency(item.after, currency)}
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
						{!readOnly && (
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
					Budget-wide funding is limited to Ready to Assign. Selected Categories
					can be funded beyond that amount.
				</p>
			</TooltipContent>
		</Tooltip>
	);
}

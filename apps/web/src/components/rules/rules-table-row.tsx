import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
	AlertTriangle,
	GripVertical,
	OctagonX,
	Play,
	Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { TransactionRuleDto } from "@/lib/contracts/transaction-rules";
import { cn } from "@/lib/utils";

export interface RuleRowSummary {
	conditions: string;
	actions: string;
}

/** One Transaction Rule in the Settings > Rules table. */
export function RulesTableRow({
	rule,
	order,
	summary,
	matches,
	dragDisabled,
	readOnly,
	onToggleEnabled,
	onToggleStop,
	onDelete,
	onOpen,
	onApply,
}: {
	rule: TransactionRuleDto;
	/** 1-based cascade position. */
	order: number;
	summary: RuleRowSummary;
	matches: number | undefined;
	dragDisabled: boolean;
	readOnly: boolean;
	onToggleEnabled: () => void;
	onToggleStop: () => void;
	onDelete: () => void;
	/** Opens the rule in the editor (read-only for Viewers). */
	onOpen: () => void;
	/** Opens the retroactive apply dialog for this rule alone. */
	onApply: () => void;
}) {
	const {
		attributes,
		listeners,
		setNodeRef,
		setActivatorNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable({ id: rule.id, disabled: dragDisabled || readOnly });

	const stopLabel = rule.stopProcessing ? "STOP" : "Continue";
	const stopClass = cn(
		"inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium",
		rule.stopProcessing
			? "border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300"
			: "border-border bg-background text-muted-foreground",
	);

	return (
		<tr
			ref={setNodeRef}
			style={{ transform: CSS.Transform.toString(transform), transition }}
			className={cn(
				"bg-card transition-colors hover:bg-muted/30",
				!rule.enabled && "opacity-60",
				isDragging && "relative z-10 bg-muted shadow-lg",
			)}
		>
			<td className="w-16 px-2 py-2.5 align-middle">
				<div className="flex items-center gap-1.5">
					{!readOnly && (
						<button
							type="button"
							ref={setActivatorNodeRef}
							{...attributes}
							{...listeners}
							disabled={dragDisabled}
							aria-label={`Drag to reorder ${rule.name}`}
							title={
								dragDisabled
									? "Clear filters to reorder"
									: "Drag to change priority"
							}
							className="cursor-grab touch-none text-muted-foreground hover:text-foreground active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-30"
						>
							<GripVertical aria-hidden="true" className="size-4" />
						</button>
					)}
					<span className="font-mono text-[11px] font-semibold text-muted-foreground">
						#{order}
					</span>
				</div>
			</td>
			<th
				scope="row"
				className="px-3 py-2.5 text-left align-middle font-normal"
			>
				<div className="flex items-center gap-1.5">
					<button
						type="button"
						onClick={onOpen}
						className="text-left font-semibold text-foreground hover:text-primary hover:underline"
					>
						<span data-rule-name>{rule.name}</span>
					</button>
					{!rule.enabled && (
						<Badge variant="outline" className="text-[10px]">
							Disabled
						</Badge>
					)}
				</div>
				<div className="mt-0.5 max-w-md truncate text-[11px] text-muted-foreground">
					<span className="font-medium text-blue-600 dark:text-blue-400">
						IF
					</span>{" "}
					{summary.conditions || "No enabled conditions"}
				</div>
				{rule.hasWarning && (
					<p className="mt-1 flex items-center gap-1 text-[11px] text-amber-800 dark:text-amber-300">
						<AlertTriangle aria-hidden="true" className="size-3 shrink-0" />
						{rule.warningMessage ?? "Needs attention"}
					</p>
				)}
			</th>
			<td className="px-3 py-2.5 align-middle">
				<div className="max-w-xs truncate text-[11px]">
					{summary.actions || (
						<span className="italic text-muted-foreground">No actions</span>
					)}
				</div>
			</td>
			<td className="px-3 py-2.5 align-middle">
				{readOnly ? (
					<span className={stopClass}>
						<OctagonX aria-hidden="true" className="size-2.5" />
						{stopLabel}
					</span>
				) : (
					<button
						type="button"
						aria-pressed={rule.stopProcessing}
						aria-label={`Stop further rules after ${rule.name}`}
						onClick={onToggleStop}
						className={cn(stopClass, "hover:bg-muted")}
					>
						<OctagonX aria-hidden="true" className="size-2.5" />
						{stopLabel}
					</button>
				)}
			</td>
			<td className="px-3 py-2.5 text-right align-middle">
				<Badge
					variant="secondary"
					aria-label="Matches"
					className="font-mono text-[11px] tabular-nums"
				>
					{matches ?? "…"}
				</Badge>
			</td>
			<td className="px-3 py-2.5 text-center align-middle">
				{readOnly ? (
					<span className="text-[11px] text-muted-foreground">
						{rule.enabled ? "On" : "Off"}
					</span>
				) : (
					<button
						type="button"
						role="switch"
						aria-checked={rule.enabled}
						aria-label={`Enabled: ${rule.name}`}
						onClick={onToggleEnabled}
						className={cn(
							"inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors",
							rule.enabled ? "bg-primary" : "bg-muted-foreground/30",
						)}
					>
						<span
							className={cn(
								"size-3 rounded-full bg-white shadow-xs transition-transform",
								rule.enabled ? "translate-x-3" : "translate-x-0",
							)}
						/>
					</button>
				)}
			</td>
			<td className="px-3 py-2.5 text-right align-middle">
				{!readOnly && (
					<Button
						type="button"
						size="icon-sm"
						variant="ghost"
						aria-label={`Apply ${rule.name}`}
						title="Apply…"
						className="text-muted-foreground hover:text-foreground"
						onClick={onApply}
					>
						<Play aria-hidden="true" className="size-3.5" />
					</Button>
				)}
				{!readOnly && (
					<Button
						type="button"
						size="icon-sm"
						variant="ghost"
						aria-label={`Delete ${rule.name}`}
						title="Delete rule"
						className="text-muted-foreground hover:text-destructive"
						onClick={onDelete}
					>
						<Trash2 aria-hidden="true" className="size-3.5" />
					</Button>
				)}
			</td>
		</tr>
	);
}

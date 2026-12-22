import {
	AlertTriangle,
	Archive,
	ArchiveRestore,
	ArrowDown,
	ArrowUp,
	CheckCircle2,
	Pencil,
	Plus,
	Target,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { GoalDto } from "@/lib/contracts/goals";
import { useFormatAmount } from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";

/**
 * Discriminated selection for the Variant C Master-Detail Planner Rail.
 * Downstream specs extend this with `sectionId: "pay-down"` (T4) and
 * `sectionId: "loan-planner"` (#51) without changing Save Up rail logic.
 */
export type PlannerSelection =
	| { kind: "save_up"; id: string }
	| { kind: "custom"; sectionId: string; id: string };

/** Extension seam for additional rail sections (Pay Down Goals, Loan Planner). */
export interface PlannerRailSection {
	id: string;
	title: string;
	trailingHeader?: string;
	content: React.ReactNode;
}

export function PlannerRail({
	goals,
	selected,
	onSelect,
	currency,
	readOnly,
	amountLocked,
	onCreateGoal,
	onEditGoal,
	onToggleArchive,
	onReorderGoals,
	extraSections = [],
	footerSlot,
}: {
	goals: GoalDto[];
	selected: PlannerSelection | null;
	onSelect: (selection: PlannerSelection) => void;
	currency: string;
	readOnly: boolean;
	amountLocked: boolean;
	onCreateGoal: () => void;
	onEditGoal: (goal: GoalDto) => void;
	onToggleArchive: (goal: GoalDto) => void;
	onReorderGoals: (goalIds: string[]) => void;
	extraSections?: PlannerRailSection[];
	/** Pinned below every section (the **Account Allocation Guard**). */
	footerSlot?: React.ReactNode;
}) {
	const formatAmount = useFormatAmount();

	const activeGoals = goals.filter((g) => !g.isArchived && !g.isCompleted);
	const completedGoals = goals.filter((g) => !g.isArchived && g.isCompleted);
	const archivedGoals = goals.filter((g) => g.isArchived);

	function moveActiveGoal(index: number, delta: -1 | 1) {
		const targetIndex = index + delta;
		if (targetIndex < 0 || targetIndex >= activeGoals.length) return;
		const reordered = [...activeGoals];
		const [moved] = reordered.splice(index, 1);
		reordered.splice(targetIndex, 0, moved);
		onReorderGoals(reordered.map((g) => g.id));
	}

	function renderGoalRow(
		goal: GoalDto,
		reorderControls?: { index: number; total: number },
	) {
		const isSelected = selected?.kind === "save_up" && selected.id === goal.id;
		return (
			<div
				key={goal.id}
				className={cn(
					"group flex items-center gap-1 rounded-lg border border-transparent transition-colors",
					isSelected
						? "bg-primary text-primary-foreground"
						: "hover:bg-muted/60",
				)}
			>
				<button
					type="button"
					onClick={() => onSelect({ kind: "save_up", id: goal.id })}
					aria-current={isSelected ? "true" : undefined}
					className="flex min-w-0 flex-1 items-center justify-between gap-2 px-2.5 py-2 text-left"
				>
					<div className="flex min-w-0 items-center gap-2">
						<span
							className={cn(
								"size-2 shrink-0 rounded-full",
								isSelected
									? "bg-primary-foreground"
									: goal.isArchived
										? "bg-muted-foreground/50"
										: goal.isCompleted
											? "bg-emerald-500"
											: goal.projection.status === "at_risk"
												? "bg-amber-500"
												: "bg-emerald-500",
							)}
						/>
						<div className="min-w-0">
							<div className="flex items-center gap-1.5 truncate text-xs font-medium">
								<span className="truncate">{goal.name}</span>
								{goal.isCompleted && (
									<CheckCircle2
										className="size-3 shrink-0 opacity-80"
										aria-label="Completed"
									/>
								)}
								{goal.hasOverAllocatedAccount && (
									<AlertTriangle
										className={cn(
											"size-3 shrink-0",
											isSelected
												? "text-primary-foreground"
												: "text-destructive",
										)}
										aria-label="Over-allocated"
									/>
								)}
							</div>
							<div
								className={cn(
									"text-[11px] tabular-nums",
									isSelected
										? "text-primary-foreground/80"
										: "text-muted-foreground",
								)}
							>
								{goal.projection.progressPct}% ·{" "}
								{formatAmount(goal.monthlyPlanned, currency)}/mo
							</div>
						</div>
					</div>
					<span className="shrink-0 text-xs font-semibold tabular-nums">
						{formatAmount(goal.projection.netFunded, currency)}
					</span>
				</button>

				<div className="flex shrink-0 items-center gap-0.5 pr-1">
					{reorderControls && reorderControls.total > 1 && (
						<>
							<Button
								type="button"
								size="icon"
								variant="ghost"
								disabled={readOnly || reorderControls.index === 0}
								aria-label={`Move ${goal.name} up`}
								onClick={() => moveActiveGoal(reorderControls.index, -1)}
								className={cn(
									"size-6",
									isSelected &&
										"text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground",
								)}
							>
								<ArrowUp className="size-3" />
							</Button>
							<Button
								type="button"
								size="icon"
								variant="ghost"
								disabled={
									readOnly ||
									reorderControls.index === reorderControls.total - 1
								}
								aria-label={`Move ${goal.name} down`}
								onClick={() => moveActiveGoal(reorderControls.index, 1)}
								className={cn(
									"size-6",
									isSelected &&
										"text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground",
								)}
							>
								<ArrowDown className="size-3" />
							</Button>
						</>
					)}
					<Button
						type="button"
						size="icon"
						variant="ghost"
						disabled={amountLocked}
						aria-label={`Edit ${goal.name}`}
						onClick={() => onEditGoal(goal)}
						className={cn(
							"size-6",
							isSelected &&
								"text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground",
						)}
					>
						<Pencil className="size-3" />
					</Button>
					<Button
						type="button"
						size="icon"
						variant="ghost"
						disabled={readOnly}
						aria-label={
							goal.isArchived
								? `Unarchive ${goal.name}`
								: `Archive ${goal.name}`
						}
						onClick={() => onToggleArchive(goal)}
						className={cn(
							"size-6",
							isSelected &&
								"text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground",
						)}
					>
						{goal.isArchived ? (
							<ArchiveRestore className="size-3" />
						) : (
							<Archive className="size-3" />
						)}
					</Button>
				</div>
			</div>
		);
	}

	return (
		<div className="space-y-3">
			<Card>
				<CardContent className="divide-y p-0 text-xs">
					{/* Save Up Goals section */}
					<div className="p-2.5">
						<div className="mb-2 flex items-center justify-between gap-2 px-1.5">
							<div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
								<Target className="size-3.5" aria-hidden="true" />
								<span>Save Up Goals</span>
							</div>
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={amountLocked}
								onClick={onCreateGoal}
								className="h-7 gap-1 px-2 text-xs"
							>
								<Plus className="size-3.5" aria-hidden="true" />
								New Goal
							</Button>
						</div>

						{activeGoals.length === 0 ? (
							<p className="px-1.5 py-2 text-xs text-muted-foreground">
								No active Save Up Goals yet.
							</p>
						) : (
							<div className="space-y-1">
								{activeGoals.map((goal, idx) =>
									renderGoalRow(goal, {
										index: idx,
										total: activeGoals.length,
									}),
								)}
							</div>
						)}
					</div>

					{/* Completed Goals */}
					{completedGoals.length > 0 && (
						<div className="p-2.5">
							<div className="mb-1.5 flex items-center justify-between px-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
								<span>Completed</span>
								<Badge variant="outline" className="text-[10px]">
									{completedGoals.length}
								</Badge>
							</div>
							<div className="space-y-1">
								{completedGoals.map((goal) => renderGoalRow(goal))}
							</div>
						</div>
					)}

					{/* Archived Goals */}
					{archivedGoals.length > 0 && (
						<div className="p-2.5">
							<div className="mb-1.5 flex items-center justify-between px-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
								<span>Archived</span>
								<Badge variant="outline" className="text-[10px]">
									{archivedGoals.length}
								</Badge>
							</div>
							<div className="space-y-1">
								{archivedGoals.map((goal) => renderGoalRow(goal))}
							</div>
						</div>
					)}

					{/* Extension seam for Pay Down Goals (T4) & Loan Planner (#51) */}
					{extraSections.map((section) => (
						<div key={section.id} className="p-2.5">
							<div className="mb-1.5 flex items-center justify-between px-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
								<span>{section.title}</span>
								{section.trailingHeader && (
									<span>{section.trailingHeader}</span>
								)}
							</div>
							{section.content}
						</div>
					))}
				</CardContent>
			</Card>

			{/* Pinned to the bottom of the viewport while a long rail scrolls. */}
			{footerSlot && (
				<div className="bg-background lg:sticky lg:bottom-0 lg:max-h-[45dvh] lg:overflow-y-auto lg:pb-2">
					{footerSlot}
				</div>
			)}
		</div>
	);
}

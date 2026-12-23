import {
	AlertTriangle,
	Archive,
	ArchiveRestore,
	ArrowDown,
	ArrowUp,
	CheckCircle2,
	Landmark,
	Pencil,
	Plus,
	ShieldAlert,
	Target,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { GoalKind } from "@/lib/contracts/common";
import type { GoalDto } from "@/lib/contracts/goals";
import { useFormatAmount } from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";
import { payoffLabel } from "./payoff-label";

/**
 * Discriminated selection for the Variant C Master-Detail Planner Rail.
 * The Loan Planner (#51) extends it with `LOAN_PLANNER_SECTION_ID` without
 * changing the Goal rows.
 */
export type PlannerSelection =
	| { kind: GoalKind; id: string }
	| { kind: "custom"; sectionId: string; id: string };

/**
 * The Loan Planner's rail section (#51), whose item IDs are account IDs plus
 * the Strategy Arena's. While a page has it, Pay Down Goals open their
 * liabilities there.
 */
export const LOAN_PLANNER_SECTION_ID = "loan-planner";

/** Extension seam for additional rail sections (Loan Planner). */
export interface PlannerRailSection {
	id: string;
	title: string;
	trailingHeader?: string;
	content: React.ReactNode;
}

/** One rail section under its heading, on any planner rail. */
export function PlannerRailSectionView({
	section,
}: {
	section: PlannerRailSection;
}) {
	return (
		<div className="p-2.5">
			<div className="mb-1.5 flex items-center justify-between px-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
				<span>{section.title}</span>
				{section.trailingHeader && <span>{section.trailingHeader}</span>}
			</div>
			{section.content}
		</div>
	);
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
	onCreateGoal: (kind: GoalKind) => void;
	onEditGoal: (goal: GoalDto) => void;
	onToggleArchive: (goal: GoalDto) => void;
	onReorderGoals: (goalIds: string[]) => void;
	extraSections?: PlannerRailSection[];
	/** Pinned below every section (the **Account Allocation Guard**). */
	footerSlot?: React.ReactNode;
}) {
	const formatAmount = useFormatAmount();

	const activeGoals = goals.filter((g) => !g.isArchived && !g.isCompleted);
	const saveUpGoals = activeGoals.filter(({ kind }) => kind === "save_up");
	const payDownGoals = activeGoals.filter(({ kind }) => kind === "pay_down");
	const completedGoals = goals.filter((g) => !g.isArchived && g.isCompleted);
	const archivedGoals = goals.filter((g) => g.isArchived);

	/** Moves a Goal within its section; the other kind keeps its own order. */
	function moveGoal(section: GoalDto[], index: number, delta: -1 | 1) {
		const targetIndex = index + delta;
		if (targetIndex < 0 || targetIndex >= section.length) return;
		const reordered = [...section];
		const [moved] = reordered.splice(index, 1);
		reordered.splice(targetIndex, 0, moved);
		onReorderGoals(reordered.map((g) => g.id));
	}

	function renderGoalRow(
		goal: GoalDto,
		reorderControls?: { index: number; section: GoalDto[] },
	) {
		const isSelected = selected?.kind === goal.kind && selected.id === goal.id;
		const needsAttention =
			goal.kind === "save_up"
				? goal.projection.status === "at_risk"
				: goal.hasDoubleCountConflict || goal.projection.payoffMonths === null;
		const monthlyPlanned = `${formatAmount(goal.monthlyPlanned, currency)}/mo`;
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
					onClick={() => onSelect({ kind: goal.kind, id: goal.id })}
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
											: needsAttention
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
								{goal.kind === "pay_down" && goal.hasDoubleCountConflict && (
									<ShieldAlert
										className={cn(
											"size-3 shrink-0",
											isSelected
												? "text-amber-400 dark:text-amber-600"
												: "text-amber-600 dark:text-amber-400",
										)}
										aria-label="Double-counted"
									/>
								)}
								{goal.kind === "save_up" && goal.hasOverAllocatedAccount && (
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
								{goal.kind === "save_up"
									? `${goal.projection.progressPct}% · ${monthlyPlanned}`
									: payoffLabel(goal, goal.projection)}
							</div>
						</div>
					</div>
					<span className="shrink-0 text-xs font-semibold tabular-nums">
						{goal.kind === "save_up"
							? formatAmount(goal.projection.netFunded, currency)
							: monthlyPlanned}
					</span>
				</button>

				<div className="flex shrink-0 items-center gap-0.5 pr-1">
					{reorderControls && reorderControls.section.length > 1 && (
						<>
							<Button
								type="button"
								size="icon"
								variant="ghost"
								disabled={readOnly || reorderControls.index === 0}
								aria-label={`Move ${goal.name} up`}
								onClick={() =>
									moveGoal(reorderControls.section, reorderControls.index, -1)
								}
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
									reorderControls.index === reorderControls.section.length - 1
								}
								aria-label={`Move ${goal.name} down`}
								onClick={() =>
									moveGoal(reorderControls.section, reorderControls.index, 1)
								}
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
								onClick={() => onCreateGoal("save_up")}
								className="h-7 gap-1 px-2 text-xs"
							>
								<Plus className="size-3.5" aria-hidden="true" />
								New Goal
							</Button>
						</div>

						{saveUpGoals.length === 0 ? (
							<p className="px-1.5 py-2 text-xs text-muted-foreground">
								No active Save Up Goals yet.
							</p>
						) : (
							<div className="space-y-1">
								{saveUpGoals.map((goal, index) =>
									renderGoalRow(goal, { index, section: saveUpGoals }),
								)}
							</div>
						)}
					</div>

					{/* Pay Down Goals section */}
					<div className="p-2.5">
						<div className="mb-2 flex items-center justify-between gap-2 px-1.5">
							<div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
								<Landmark className="size-3.5" aria-hidden="true" />
								<span>Pay Down Goals</span>
							</div>
							<Button
								type="button"
								size="sm"
								variant="outline"
								disabled={amountLocked}
								onClick={() => onCreateGoal("pay_down")}
								className="h-7 gap-1 px-2 text-xs"
							>
								<Plus className="size-3.5" aria-hidden="true" />
								New Pay Down Goal
							</Button>
						</div>
						{payDownGoals.length === 0 ? (
							<p className="px-1.5 py-2 text-xs text-muted-foreground">
								No active Pay Down Goals yet.
							</p>
						) : (
							<div className="space-y-1">
								{payDownGoals.map((goal, index) =>
									renderGoalRow(goal, { index, section: payDownGoals }),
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

					{/* Extension seam for the Loan Planner (#51) */}
					{extraSections.map((section) => (
						<PlannerRailSectionView key={section.id} section={section} />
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

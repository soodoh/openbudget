import { Goal as GoalIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	GOAL_LINK_KIND_LABELS,
	GOAL_LINK_KINDS,
	type Minor,
} from "@/lib/contracts/common";
import {
	type GoalDto,
	type GoalLink,
	type GoalLinkFields,
	goalLinkAmountRefusal,
	goalLinkGoalRefusal,
	goalLinkOf,
} from "@/lib/contracts/goals";

/** What the Goal link controls need to know about each of the Budget's Goals. */
export type LinkableGoal = Pick<GoalDto, "id" | "name" | "kind" | "isArchived">;

const NO_GOAL = "__none__";
const NO_GOAL_LABEL = "No Goal";

const linkKey = (link: GoalLink) => `${link.goalLinkKind}:${link.goalId}`;

/** "Spend from Goal: Japan Trip", or just the kind while the Goal is unknown. */
function goalLinkLabel(link: GoalLink, goals: readonly LinkableGoal[]): string {
	const kind = GOAL_LINK_KIND_LABELS[link.goalLinkKind];
	const name = goals.find(({ id }) => id === link.goalId)?.name;
	return name ? `${kind}: ${name}` : kind;
}

/** Every link a new choice can make: each active Goal with each kind it takes. */
function goalLinkChoices(goals: readonly LinkableGoal[]): GoalLink[] {
	return goals
		.filter((goal) => !goal.isArchived)
		.flatMap((goal) =>
			GOAL_LINK_KINDS.filter(
				(kind) => goalLinkGoalRefusal(kind, goal.kind) === null,
			).map((goalLinkKind) => ({ goalId: goal.id, goalLinkKind })),
		);
}

/**
 * Picks a transaction's or split line's Goal and how it links to it, in one
 * control, so the two are always set or cleared together. An inflow can't be
 * linked as **Spend from Goal**.
 */
export function GoalLinkSelect({
	id,
	goals,
	value,
	amount,
	onChange,
	ariaLabel,
	disabled,
	className,
}: {
	id?: string;
	goals: readonly LinkableGoal[];
	value: GoalLink | null;
	amount: Minor;
	onChange: (link: GoalLink | null) => void;
	ariaLabel: string;
	disabled?: boolean;
	className?: string;
}) {
	const choices = goalLinkChoices(goals);
	// A link to a Goal archived since stays selectable, so it can be kept.
	const options =
		value && !choices.some((choice) => linkKey(choice) === linkKey(value))
			? [value, ...choices]
			: choices;
	return (
		<Select
			value={value ? linkKey(value) : NO_GOAL}
			disabled={disabled}
			onValueChange={(next) => {
				if (next === null) return;
				onChange(options.find((option) => linkKey(option) === next) ?? null);
			}}
		>
			<SelectTrigger id={id} aria-label={ariaLabel} className={className}>
				<SelectValue>
					{value ? goalLinkLabel(value, goals) : NO_GOAL_LABEL}
				</SelectValue>
			</SelectTrigger>
			<SelectContent>
				<SelectItem value={NO_GOAL}>{NO_GOAL_LABEL}</SelectItem>
				{options.map((option) => (
					<SelectItem
						key={linkKey(option)}
						value={linkKey(option)}
						// An amount not typed in yet (0) is no reason to block a choice.
						disabled={
							amount > 0 &&
							goalLinkAmountRefusal(option.goalLinkKind, amount) !== null
						}
					>
						{goalLinkLabel(option, goals)}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

/** Shows what a transaction or split line is linked to; nothing when unlinked. */
export function GoalLinkBadge({
	fields,
	goals,
	testId,
}: {
	fields: GoalLinkFields;
	goals: readonly LinkableGoal[];
	testId: string;
}) {
	const link = goalLinkOf(fields);
	if (!link) return null;
	return (
		<Badge
			variant="outline"
			data-testid={testId}
			className="h-5 gap-1 border-emerald-500/30 bg-emerald-500/10 px-1.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-300"
		>
			<GoalIcon className="size-2.5" aria-hidden="true" />
			{goalLinkLabel(link, goals)}
		</Badge>
	);
}

/** Links a Register selection to a Goal, or unlinks it. */
export function BulkGoalLinkMenu({
	goals,
	amounts,
	disabled,
	onSelect,
}: {
	goals: readonly LinkableGoal[];
	/** Amounts of every selected unsplit transaction and split line. */
	amounts: readonly Minor[];
	disabled: boolean;
	onSelect: (link: GoalLink | null) => void;
}) {
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={
					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={disabled}
					/>
				}
			>
				<GoalIcon className="size-3.5" />
				Link to Goal
			</DropdownMenuTrigger>
			<DropdownMenuContent className="max-h-72 w-64">
				<DropdownMenuItem onClick={() => onSelect(null)}>
					Unlink from Goal
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				{goalLinkChoices(goals).map((choice) => (
					<DropdownMenuItem
						key={linkKey(choice)}
						disabled={amounts.some(
							(amount) =>
								goalLinkAmountRefusal(choice.goalLinkKind, amount) !== null,
						)}
						onClick={() => onSelect(choice)}
					>
						{goalLinkLabel(choice, goals)}
					</DropdownMenuItem>
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

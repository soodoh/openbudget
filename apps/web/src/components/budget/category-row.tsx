import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
	CircleAlert,
	CircleCheck,
	Clock,
	CreditCard,
	GripVertical,
	Pause,
	TriangleAlert,
} from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import type { GridCategory } from "@/lib/contracts/budget";
import { AVAILABLE_STATUS_LABELS } from "@/lib/contracts/common";
import { formatMinorForInput } from "@/lib/currency";
import { useDifferentiateWithoutColor } from "@/lib/differentiate-without-color";
import {
	useAmountEditsLocked,
	useFormatAmount,
	useHideAmounts,
} from "@/lib/hide-amounts";
import { evaluateMinorExpression } from "@/lib/math-expression";
import { cn } from "@/lib/utils";
import { gridColumns } from "./grid-header";

interface CategoryRowProps {
	category: GridCategory;
	currency: string;
	isSelected: boolean;
	dragDisabled: boolean;
	readOnly: boolean;
	assignmentPending: boolean;
	onSelect: (id: string) => void;
	onToggleCheckbox: (id: string) => void;
	onRename: (id: string, name: string) => void;
	onAssign: (category: GridCategory, amount: number) => void;
	onMove: (category: GridCategory) => void;
	onError: (error: Error) => void;
}

const fundedTone =
	"bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-300";
const warningTone =
	"bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300";
const availableCues = {
	funded: { tone: fundedTone, Icon: CircleCheck },
	underfunded: { tone: warningTone, Icon: CircleAlert },
	upcoming_shortfall: { tone: warningTone, Icon: Clock },
	overspent: {
		tone: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
		Icon: TriangleAlert,
	},
	credit_overspending: { tone: warningTone, Icon: CreditCard },
};

function CategoryProgress({
	category,
	currency,
}: {
	category: GridCategory;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	const hideAmounts = useHideAmounts();
	const { plan, available } = category;
	const overspent = available < 0;
	if (
		plan.cardPayment
			? plan.target?.rolloverBehavior !== "cc_payoff_by_date"
			: (!plan.target || (plan.targetSnoozed && !overspent)) &&
				plan.scheduledOutflow <= 0
	)
		return null;
	const upcoming = plan.status === "upcoming_shortfall";
	const funded = plan.status === "funded";
	const label = overspent
		? `${formatAmount(-available, currency)} overspent`
		: upcoming
			? `Upcoming: ${formatAmount(plan.scheduledOutflow, currency)}`
			: funded
				? "Funded"
				: `${formatAmount(plan.needed, currency)} more needed`;
	const coverage = upcoming ? Math.max(0, available) : plan.funded;
	const goal = upcoming ? plan.scheduledOutflow : coverage + plan.needed;
	const percent = funded
		? 100
		: overspent
			? 0
			: goal > 0
				? Math.round((100 * coverage) / goal)
				: 0;
	return (
		<progress
			max={100}
			value={hideAmounts ? undefined : percent}
			aria-label={`${category.name}: ${label}`}
			title={label}
			className={cn(
				"h-1 w-full overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-muted",
				overspent
					? "bg-red-200"
					: funded
						? "[&::-webkit-progress-value]:bg-emerald-600 [&::-moz-progress-bar]:bg-emerald-600"
						: "[&::-webkit-progress-value]:bg-amber-500 [&::-moz-progress-bar]:bg-amber-500",
				overspent && "[&::-webkit-progress-bar]:bg-red-400",
			)}
		/>
	);
}

export function CategoryRow({
	category,
	currency,
	isSelected,
	dragDisabled,
	readOnly,
	assignmentPending,
	onSelect,
	onToggleCheckbox,
	onRename,
	onAssign,
	onMove,
	onError,
}: CategoryRowProps) {
	const [nameDraft, setNameDraft] = useState<string | null>(null);
	const [assignmentDraft, setAssignmentDraft] = useState<string | null>(null);
	const [invalidAmount, setInvalidAmount] = useState(false);
	const formatAmount = useFormatAmount();
	const amountLocked = useAmountEditsLocked(readOnly);
	const differentiateWithoutColor = useDifferentiateWithoutColor();
	if (amountLocked && assignmentDraft !== null) {
		setAssignmentDraft(null);
		setInvalidAmount(false);
	}
	const editingAssignment = useRef(false);
	const restoreAssignedFocus = useRef(false);
	const focusAssignedButton = useCallback(
		(button: HTMLButtonElement | null) => {
			if (button && restoreAssignedFocus.current) {
				restoreAssignedFocus.current = false;
				button.focus();
			}
		},
		[],
	);
	const editingName = useRef(false);
	const {
		attributes,
		listeners,
		setNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable({
		id: category.id,
		disabled: dragDisabled,
	});

	function finishName(save: boolean) {
		if (!editingName.current) return;
		editingName.current = false;
		const name = nameDraft?.trim();
		if (save && name && name !== category.name) onRename(category.id, name);
		setNameDraft(null);
	}

	function finishAssignment(action: "commit" | "blur" | "cancel") {
		if (!editingAssignment.current || assignmentDraft === null) return;
		if (!amountLocked && action !== "cancel") {
			const amount = evaluateMinorExpression(assignmentDraft, currency);
			if (amount === null) {
				if (action === "commit") {
					setInvalidAmount(true);
					return;
				}
				onError(
					new Error(
						`Enter a valid amount or math expression for ${category.name}.`,
					),
				);
			} else if (amount !== category.assigned) onAssign(category, amount);
		}
		editingAssignment.current = false;
		restoreAssignedFocus.current = action !== "blur";
		setAssignmentDraft(null);
		setInvalidAmount(false);
	}

	const creditOnly =
		category.available < 0 &&
		category.creditOverspent > 0 &&
		category.cashOverspent === 0;
	const { status, cardPayment, targetSnoozed } = category.plan;
	const paymentUnderfunded =
		cardPayment !== undefined &&
		(status === "underfunded" || status === "upcoming_shortfall");
	const availableStatus = creditOnly
		? "credit_overspending"
		: category.available < 0 && !paymentUnderfunded
			? "overspent"
			: status === "none"
				? null
				: status;
	const cue = availableStatus && availableCues[availableStatus];
	const availableTone =
		cue?.tone ??
		(category.available > 0 ? fundedTone : "bg-muted text-muted-foreground");
	const AvailableIcon =
		cue && (differentiateWithoutColor || creditOnly) ? cue.Icon : null;
	// A Target Snooze is independent of actual spending and scheduled outflows.
	const showSnoozed = differentiateWithoutColor && targetSnoozed;
	const statusText = [
		availableStatus && AVAILABLE_STATUS_LABELS[availableStatus],
		showSnoozed && AVAILABLE_STATUS_LABELS.snoozed,
	]
		.filter(Boolean)
		.join(", ");

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: clicking unused row space is equivalent to the category button.
		// biome-ignore lint/a11y/useKeyWithClickEvents: the category button and selection checkbox provide keyboard selection.
		<div
			ref={setNodeRef}
			style={{ transform: CSS.Transform.toString(transform), transition }}
			className={cn(
				gridColumns,
				"cursor-pointer items-center rounded-md px-2 py-1.5 hover:bg-muted/50",
				isSelected && "bg-muted",
				isDragging && "opacity-50",
			)}
			onClick={(event) => {
				if (
					event.target instanceof Element &&
					!event.target.closest("button, input")
				)
					onSelect(category.id);
			}}
		>
			<div className="flex min-w-0 items-center gap-1.5">
				<button
					{...attributes}
					{...listeners}
					type="button"
					disabled={dragDisabled}
					className="shrink-0 cursor-grab touch-none text-muted-foreground disabled:invisible"
					aria-label={`Drag to reorder ${category.name}`}
				>
					<GripVertical className="size-4" />
				</button>
				<input
					type="checkbox"
					className="shrink-0 accent-primary"
					checked={isSelected}
					aria-label={`Select ${category.name}`}
					onChange={() => onToggleCheckbox(category.id)}
				/>
				<div className="grid min-w-0 flex-1 gap-1">
					{nameDraft !== null ? (
						<Input
							aria-label={`Rename ${category.name}`}
							value={nameDraft}
							ref={focusAndSelect}
							onChange={(event) => setNameDraft(event.target.value)}
							onBlur={() => finishName(true)}
							onKeyDown={(event) => {
								if (event.key === "Enter" || event.key === "Escape")
									finishName(event.key === "Enter");
							}}
							className="h-7 py-0 text-sm"
						/>
					) : (
						<button
							type="button"
							className="truncate text-left text-sm"
							title={category.name}
							aria-pressed={isSelected}
							onClick={() => onSelect(category.id)}
							onDoubleClick={() => {
								editingName.current = true;
								setNameDraft(category.name);
							}}
						>
							{category.name}
						</button>
					)}
					<CategoryProgress category={category} currency={currency} />
				</div>
			</div>
			{!amountLocked && assignmentDraft !== null ? (
				<Input
					aria-label={`Assigned for ${category.name}`}
					value={assignmentDraft}
					aria-invalid={invalidAmount}
					title={
						invalidAmount
							? "Enter a valid amount or math expression"
							: undefined
					}
					ref={focusAndSelect}
					onChange={(event) => {
						setAssignmentDraft(event.target.value);
						setInvalidAmount(false);
					}}
					onBlur={() => finishAssignment("blur")}
					onKeyDown={(event) => {
						if (event.key !== "Enter" && event.key !== "Escape") return;
						event.preventDefault();
						finishAssignment(event.key === "Enter" ? "commit" : "cancel");
					}}
					className="h-7 w-full px-1 text-right text-sm tabular-nums"
				/>
			) : (
				<button
					type="button"
					ref={focusAssignedButton}
					disabled={amountLocked}
					aria-disabled={amountLocked || assignmentPending}
					aria-label={`Edit assigned for ${category.name}: ${formatAmount(category.assigned, currency)}`}
					className="rounded-sm text-right text-sm whitespace-nowrap tabular-nums hover:bg-muted"
					onClick={() => {
						if (assignmentPending) return;
						editingAssignment.current = true;
						setAssignmentDraft(
							formatMinorForInput(category.assigned, currency),
						);
					}}
				>
					{formatAmount(category.assigned, currency)}
				</button>
			)}
			<span className="text-right text-sm whitespace-nowrap tabular-nums text-muted-foreground">
				{formatAmount(category.activity, currency)}
			</span>
			<button
				type="button"
				disabled={amountLocked || assignmentPending}
				aria-label={`Move money for ${category.name}: ${formatAmount(category.available, currency)} available${statusText ? `, ${statusText}` : ""}`}
				title={differentiateWithoutColor && statusText ? statusText : undefined}
				className={cn(
					"inline-flex cursor-pointer items-center gap-1 justify-self-end rounded-full px-2 py-0.5 text-sm font-medium whitespace-nowrap tabular-nums hover:brightness-95",
					availableTone,
				)}
				onClick={() => onMove(category)}
			>
				{AvailableIcon && (
					<AvailableIcon className="size-3.5" aria-hidden="true" />
				)}
				{showSnoozed && <Pause className="size-3.5" aria-hidden="true" />}
				{formatAmount(category.available, currency)}
			</button>
		</div>
	);
}

function focusAndSelect(input: HTMLInputElement | null) {
	input?.focus();
	input?.select();
}

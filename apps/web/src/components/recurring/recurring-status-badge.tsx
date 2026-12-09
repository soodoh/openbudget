import {
	CalendarClock,
	CircleAlert,
	CircleCheck,
	CircleX,
	Hourglass,
	type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
	RECURRING_AWAITING_CONFIRMATION_LABEL,
	RECURRING_OCCURRENCE_STATUS_LABELS,
	type RecurringOccurrenceStatus,
} from "@/lib/contracts/common";
import { cn } from "@/lib/utils";

type BadgeKind = RecurringOccurrenceStatus | "awaiting_confirmation";

const BADGES: Record<
	BadgeKind,
	{ label: string; Icon: LucideIcon; icon: string; className: string }
> = {
	paid_as_expected: {
		label: RECURRING_OCCURRENCE_STATUS_LABELS.paid_as_expected,
		Icon: CircleCheck,
		icon: "paid-as-expected",
		className:
			"border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
	},
	paid_amount_changed: {
		label: RECURRING_OCCURRENCE_STATUS_LABELS.paid_amount_changed,
		Icon: CircleAlert,
		icon: "paid-amount-changed",
		className:
			"border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300",
	},
	upcoming: {
		label: RECURRING_OCCURRENCE_STATUS_LABELS.upcoming,
		Icon: CalendarClock,
		icon: "upcoming",
		className: "border-sky-500/40 bg-sky-500/10 text-sky-800 dark:text-sky-300",
	},
	awaiting_confirmation: {
		label: RECURRING_AWAITING_CONFIRMATION_LABEL,
		Icon: Hourglass,
		icon: "awaiting-confirmation",
		className: "border-sky-500/40 bg-sky-500/10 text-sky-800 dark:text-sky-300",
	},
	missed: {
		label: RECURRING_OCCURRENCE_STATUS_LABELS.missed,
		Icon: CircleX,
		icon: "missed",
		className: "border-red-500/40 bg-red-500/10 text-red-800 dark:text-red-300",
	},
};

/**
 * An occurrence's confirmation-gated status. Each status has its own icon,
 * so it never relies on colour alone.
 */
export function RecurringStatusBadge({
	status,
	awaitingConfirmation,
}: {
	status: RecurringOccurrenceStatus;
	awaitingConfirmation: boolean;
}) {
	const { label, Icon, icon, className } =
		BADGES[awaitingConfirmation ? "awaiting_confirmation" : status];
	return (
		<Badge
			variant="outline"
			data-testid="recurring-status-badge"
			className={cn("gap-1", className)}
		>
			<Icon
				aria-hidden="true"
				data-testid="recurring-status-icon"
				data-icon={icon}
			/>
			{label}
		</Badge>
	);
}

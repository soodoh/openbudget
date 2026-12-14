import { AlertTriangle, CheckCircle2, TrendingUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { GOAL_STATUS_LABELS, type GoalStatus } from "@/lib/contracts/common";

const STATUS_STYLE: Record<GoalStatus, string> = {
	ahead:
		"border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300",
	on_track:
		"border-sky-500/30 bg-sky-500/10 text-sky-700 hover:bg-sky-500/15 dark:text-sky-300",
	at_risk:
		"border-amber-500/40 bg-amber-500/15 text-amber-800 hover:bg-amber-500/20 dark:text-amber-300",
};

export function GoalStatusBadge({ status }: { status: GoalStatus }) {
	return (
		<Badge className={`gap-1 ${STATUS_STYLE[status]}`}>
			{status === "ahead" && (
				<TrendingUp className="size-3" aria-hidden="true" />
			)}
			{status === "on_track" && (
				<CheckCircle2 className="size-3" aria-hidden="true" />
			)}
			{status === "at_risk" && (
				<AlertTriangle className="size-3" aria-hidden="true" />
			)}
			{GOAL_STATUS_LABELS[status]}
		</Badge>
	);
}

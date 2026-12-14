import { Pause, RotateCcw, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ScheduleStatus } from "@/lib/contracts/common";

/**
 * Pause, Resume and End for one Scheduled Transaction, shared by the register,
 * the All Recurring tab and an occurrence's actions. A schedule can be paused
 * only while active, resumed unless active, and ended unless already ended.
 * Callers hide this for Viewers.
 */
export function ScheduleLifecycleActions({
	status,
	name,
	disabled,
	size = "sm",
	onStatus,
}: {
	status: ScheduleStatus;
	/** Names the schedule in each button's accessible name, e.g. "Pause Apple". */
	name?: string;
	disabled: boolean;
	size?: "xs" | "sm";
	onStatus: (status: ScheduleStatus) => void;
}) {
	const labelFor = (action: string) => (name ? `${action} ${name}` : undefined);
	return (
		<>
			{status === "active" && (
				<Button
					type="button"
					variant="ghost"
					size={size}
					aria-label={labelFor("Pause")}
					disabled={disabled}
					onClick={() => onStatus("paused")}
				>
					<Pause aria-hidden="true" />
					Pause
				</Button>
			)}
			{status !== "active" && (
				<Button
					type="button"
					variant="ghost"
					size={size}
					aria-label={labelFor("Resume")}
					disabled={disabled}
					onClick={() => onStatus("active")}
				>
					<RotateCcw aria-hidden="true" />
					Resume
				</Button>
			)}
			{status !== "ended" && (
				<Button
					type="button"
					variant="ghost"
					size={size}
					aria-label={labelFor("End")}
					disabled={disabled}
					onClick={() => onStatus("ended")}
				>
					<Square aria-hidden="true" />
					End
				</Button>
			)}
		</>
	);
}

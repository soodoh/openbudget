import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { addMonths, isValidMonth } from "@/lib/contracts/common";

export function getCurrentMonth(): string {
	const now = new Date();
	return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function formatMonth(month: string, includeYear = true): string {
	return new Intl.DateTimeFormat("en-US", {
		month: "long",
		year: includeYear ? "numeric" : undefined,
		timeZone: "UTC",
	}).format(new Date(`${month}-01T00:00:00Z`));
}

export function MonthNavigator({
	month,
	onMonthChange,
}: {
	month: string;
	onMonthChange: (month: string) => void;
}) {
	const pickerId = useId();
	const [open, setOpen] = useState(false);
	const [draft, setDraft] = useState(month);
	const currentMonth = getCurrentMonth();
	return (
		<div className="flex flex-wrap items-center gap-1">
			<Button
				variant="ghost"
				size="icon-sm"
				disabled={month === "0001-01"}
				onClick={() => onMonthChange(addMonths(month, -1))}
				aria-label="Previous month"
			>
				<ChevronLeft />
			</Button>
			<Popover
				open={open}
				onOpenChange={(next) => {
					if (next) setDraft(month);
					setOpen(next);
				}}
			>
				<PopoverTrigger
					render={
						<Button variant="ghost" size="sm">
							<CalendarDays />
							{formatMonth(month)}
						</Button>
					}
				/>
				<PopoverContent align="start">
					<form
						className="space-y-2"
						onSubmit={(event) => {
							event.preventDefault();
							if (isValidMonth(draft)) {
								onMonthChange(draft);
								setOpen(false);
							}
						}}
					>
						<label htmlFor={pickerId} className="block text-sm">
							Month and year{" "}
							<Input
								type="month"
								placeholder="YYYY-MM"
								id={pickerId}
								value={draft}
								min="0001-01"
								max="9999-12"
								onChange={(event) => setDraft(event.target.value)}
							/>
						</label>
						<Button type="submit" size="sm" disabled={!isValidMonth(draft)}>
							Go to month
						</Button>
					</form>
				</PopoverContent>
			</Popover>
			<Button
				variant="ghost"
				size="icon-sm"
				disabled={month === "9999-12"}
				onClick={() => onMonthChange(addMonths(month, 1))}
				aria-label="Next month"
			>
				<ChevronRight />
			</Button>
			{month !== currentMonth && (
				<Button
					variant="outline"
					size="sm"
					onClick={() => onMonthChange(currentMonth)}
				>
					Today
				</Button>
			)}
		</div>
	);
}

import { useId } from "react";
import { Input } from "@/components/ui/input";
import {
	isValidDay,
	type Month,
	monthFromDay,
	TARGET_INTERVAL_UNIT_LABELS,
	TARGET_INTERVAL_UNITS,
	type TargetIntervalUnit,
} from "@/lib/contracts/common";
import type { DatedTargetInput } from "@/lib/contracts/planning";

export interface DatedTargetDraft {
	targetDate: string;
	repeats: boolean;
	intervalCount: string;
	intervalUnit: TargetIntervalUnit;
}

export function parseDatedTargetDraft(
	cadence: DatedTargetInput["cadence"],
	draft: DatedTargetDraft,
	startMonth: Month,
):
	| (Pick<DatedTargetInput, "startMonth" | "targetDate"> & {
			intervalCount?: number;
			intervalUnit?: TargetIntervalUnit;
	  })
	| null {
	const { targetDate, repeats, intervalUnit } = draft;
	if (!isValidDay(targetDate) || monthFromDay(targetDate) < startMonth)
		return null;
	if (cadence === "yearly" || !repeats) return { targetDate, startMonth };
	const intervalCount = Number(draft.intervalCount);
	return Number.isSafeInteger(intervalCount) && intervalCount > 0
		? { targetDate, startMonth, intervalCount, intervalUnit }
		: null;
}

export function DatedTargetFields({
	cadence,
	draft,
	onChange,
	startMonth,
	pending,
}: {
	cadence: DatedTargetInput["cadence"];
	draft: DatedTargetDraft;
	onChange: (draft: DatedTargetDraft) => void;
	startMonth: Month;
	pending: boolean;
}) {
	const fieldId = useId();
	return (
		<>
			<label
				className="block space-y-1 text-xs text-muted-foreground"
				htmlFor={`${fieldId}-date`}
			>
				<span>Target date</span>
				<Input
					id={`${fieldId}-date`}
					type="date"
					min={`${startMonth}-01`}
					max="9999-12-31"
					className="text-foreground"
					value={draft.targetDate}
					disabled={pending}
					required
					onChange={(event) =>
						onChange({ ...draft, targetDate: event.target.value })
					}
				/>
			</label>
			{cadence === "custom" && (
				<>
					<label className="flex items-center gap-2 text-xs text-muted-foreground">
						<input
							type="checkbox"
							checked={draft.repeats}
							disabled={pending}
							onChange={(event) =>
								onChange({ ...draft, repeats: event.target.checked })
							}
						/>
						<span>Repeat Target</span>
					</label>
					{draft.repeats && (
						<div className="grid grid-cols-2 gap-2">
							<label
								className="block space-y-1 text-xs text-muted-foreground"
								htmlFor={`${fieldId}-interval`}
							>
								<span>Repeat interval</span>
								<Input
									id={`${fieldId}-interval`}
									type="number"
									min={1}
									className="text-foreground"
									value={draft.intervalCount}
									disabled={pending}
									required
									onChange={(event) =>
										onChange({ ...draft, intervalCount: event.target.value })
									}
								/>
							</label>
							<label className="block space-y-1 text-xs text-muted-foreground">
								<span>Repeat unit</span>
								<select
									className="h-8 w-full rounded-lg border border-input bg-background px-2 text-sm text-foreground"
									value={draft.intervalUnit}
									disabled={pending}
									onChange={(event) =>
										onChange({
											...draft,
											intervalUnit: event.target.value as TargetIntervalUnit,
										})
									}
								>
									{TARGET_INTERVAL_UNITS.map((unit) => (
										<option key={unit} value={unit}>
											{TARGET_INTERVAL_UNIT_LABELS[unit]}
										</option>
									))}
								</select>
							</label>
						</div>
					)}
				</>
			)}
		</>
	);
}

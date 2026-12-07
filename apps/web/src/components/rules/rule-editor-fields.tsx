import { X } from "lucide-react";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import {
	formatMinorForInput,
	getMinorUnitExponent,
	toMinorUnits,
} from "@/lib/currency";
import { cn } from "@/lib/utils";

export const selectClass =
	"h-8 rounded-md border border-input bg-background px-2 text-xs disabled:cursor-not-allowed disabled:opacity-60";

/** Picks several IDs (Payees, Accounts, Categories, Tags) by name. */
export function IdListPicker({
	label,
	options,
	selected,
	onChange,
	readOnly,
}: {
	label: string;
	options: ReadonlyMap<string, string>;
	selected: readonly string[];
	onChange: (ids: string[]) => void;
	readOnly: boolean;
}) {
	const unselected = [...options].filter(([id]) => !selected.includes(id));
	return (
		<div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
			{selected.map((id) => {
				const name = options.get(id) ?? "Unknown";
				return (
					<span
						key={id}
						className="inline-flex items-center gap-1 rounded-full border bg-muted/50 px-2 py-0.5 text-[11px]"
					>
						{name}
						{!readOnly && (
							<button
								type="button"
								aria-label={`Remove ${name}`}
								onClick={() => onChange(selected.filter((x) => x !== id))}
								className="text-muted-foreground hover:text-foreground"
							>
								<X aria-hidden="true" className="size-3" />
							</button>
						)}
					</span>
				);
			})}
			{!readOnly && (
				<select
					aria-label={label}
					value=""
					onChange={(event) => {
						if (event.target.value) onChange([...selected, event.target.value]);
					}}
					className={cn(selectClass, "min-w-28")}
				>
					<option value="">Add…</option>
					{unselected.map(([id, name]) => (
						<option key={id} value={id}>
							{name}
						</option>
					))}
				</select>
			)}
		</div>
	);
}

/** A positive amount in major units, kept as typed until it parses. */
export function MoneyInput({
	label,
	value,
	currency,
	onChange,
	readOnly,
}: {
	label: string;
	value: number;
	currency: string;
	onChange: (minor: number) => void;
	readOnly: boolean;
}) {
	const [text, setText] = useState(() => formatMinorForInput(value, currency));
	return (
		<Input
			aria-label={label}
			inputMode="decimal"
			value={text}
			readOnly={readOnly}
			onChange={(event) => {
				setText(event.target.value);
				const parsed = Number(event.target.value.replace(/[,$\s]/g, ""));
				if (
					Number.isFinite(parsed) &&
					parsed >= 0 &&
					Number.isInteger(
						Number((parsed * 10 ** getMinorUnitExponent(currency)).toFixed(6)),
					)
				) {
					onChange(toMinorUnits(parsed, currency));
				}
			}}
			className="h-8 w-28 text-xs tabular-nums"
		/>
	);
}

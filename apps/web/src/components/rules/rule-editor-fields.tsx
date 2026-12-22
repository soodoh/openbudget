import { X } from "lucide-react";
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
	emptyLabel,
}: {
	label: string;
	options: ReadonlyMap<string, string>;
	selected: readonly string[];
	onChange: (ids: string[]) => void;
	readOnly: boolean;
	emptyLabel?: string;
}) {
	const unselected = [...options].filter(([id]) => !selected.includes(id));
	return (
		<div className="flex min-w-28 flex-1 flex-wrap items-center gap-1">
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
			{readOnly && selected.length === 0 && emptyLabel && (
				<span className="text-xs italic text-muted-foreground">
					{emptyLabel}
				</span>
			)}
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

import { allowedSyncModes } from "@/lib/contracts/bank-sync";
import {
	type AccountType,
	SYNC_MODE_LABELS,
	type SyncMode,
} from "@/lib/contracts/common";
import { cn } from "@/lib/utils";

export interface SyncModeSelectorProps {
	/** Decides which Sync Modes are offered (Budget Accounts have one). */
	accountType: AccountType;
	value: SyncMode;
	onChange: (mode: SyncMode) => void;
	/** Accessible name, e.g. `Sync Mode for Everyday Checking`. */
	label: string;
	disabled?: boolean;
	size?: "default" | "sm";
}

/**
 * A linked account's Sync Mode, limited to the modes its account type
 * allows. Disabled when only one mode applies.
 */
export function SyncModeSelector({
	accountType,
	value,
	onChange,
	label,
	disabled = false,
	size = "default",
}: SyncModeSelectorProps) {
	const modes = allowedSyncModes(accountType);
	return (
		<select
			aria-label={label}
			className={cn(
				"rounded-md border border-input bg-background px-2 disabled:cursor-not-allowed disabled:opacity-60",
				size === "sm" ? "h-7 text-xs" : "h-8 w-full text-sm",
			)}
			value={value}
			disabled={disabled || modes.length === 1}
			onChange={(event) => onChange(event.target.value as SyncMode)}
		>
			{modes.map((mode) => (
				<option key={mode} value={mode}>
					{SYNC_MODE_LABELS[mode]}
				</option>
			))}
		</select>
	);
}

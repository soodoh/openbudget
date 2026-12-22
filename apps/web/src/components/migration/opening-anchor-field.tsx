import { useId, useRef, useState } from "react";
import { parseMoneyInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isValidMinor, type Minor } from "@/lib/contracts/common";
import type {
	MigrationPreviewAccount,
	MigrationPreviewOpeningAnchor,
	MonarchImportOverrides,
} from "@/lib/contracts/migration";
import { formatMinorForInput, formatSafeCurrency } from "@/lib/currency";

const INVALID_MESSAGE = "Enter an amount, or clear the field.";

/** By account ref: an entered current balance, or null for no anchor. */
export type CurrentBalances = NonNullable<
	MonarchImportOverrides["currentBalances"]
>;

export interface OpeningAnchorControl {
	currentBalances: CurrentBalances;
	/** `undefined` goes back to the account's latest snapshot. */
	onChange: (
		account: MigrationPreviewAccount,
		currentBalance: Minor | null | undefined,
	) => void;
	disabled: boolean;
}

/**
 * The balance a Preview account is anchored to, which sets its Starting
 * Balance. It shows the latest **Account Balance Snapshot** until the user
 * types a current balance or clears it, and applies an edit on Enter or when
 * focus leaves the field.
 */
export function OpeningAnchorField({
	account,
	anchor,
	currency,
	control,
}: {
	account: MigrationPreviewAccount;
	anchor: MigrationPreviewOpeningAnchor;
	currency: string;
	control: OpeningAnchorControl;
}) {
	const { latestSnapshot, opening } = anchor;
	const entered = control.currentBalances[account.ref];
	const balance = entered === undefined ? latestSnapshot?.balance : entered;
	/** What the user is typing, until it is applied. */
	const [draft, setDraft] = useState<string | null>(null);
	const [invalid, setInvalid] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);
	const hintId = useId();

	function setProblem(problem: string) {
		// Blocks the form's submit, so an amount that doesn't parse can't be
		// left behind by an import.
		inputRef.current?.setCustomValidity(problem);
		setInvalid(problem !== "");
	}

	function apply() {
		if (draft === null) return;
		if (!draft.trim()) {
			setProblem("");
			setDraft(null);
			// Without a snapshot, blank is already the default.
			const next = latestSnapshot ? null : undefined;
			if (next !== entered) control.onChange(account, next);
			return;
		}
		const minor = parseMoneyInput(draft, currency, true);
		if (minor === null || !isValidMinor(minor)) {
			setProblem(INVALID_MESSAGE);
			return;
		}
		setProblem("");
		setDraft(null);
		if (minor !== entered) control.onChange(account, minor);
	}

	const source =
		typeof entered === "number"
			? "Current balance"
			: entered === undefined && latestSnapshot
				? `Snapshot from ${latestSnapshot.date}`
				: "Not anchored";

	return (
		<div className="flex flex-col items-end gap-1">
			<Input
				ref={inputRef}
				aria-label={`Anchor balance for ${account.name}`}
				aria-describedby={hintId}
				aria-invalid={invalid || undefined}
				inputMode="decimal"
				placeholder="Current balance"
				className="h-8 w-32 text-right text-xs tabular-nums"
				value={
					draft ??
					(typeof balance === "number"
						? formatMinorForInput(balance, currency)
						: "")
				}
				disabled={control.disabled}
				onChange={(event) => {
					setProblem("");
					setDraft(event.target.value);
				}}
				onBlur={apply}
				onKeyDown={(event) => {
					if (event.key !== "Enter") return;
					// Enter applies the anchor; it must not submit the import.
					event.preventDefault();
					apply();
				}}
			/>
			<div id={hintId} className="text-muted-foreground text-xs">
				{invalid ? (
					<p className="text-destructive">{INVALID_MESSAGE}</p>
				) : (
					<p>{source}</p>
				)}
				{opening && (
					<p>
						Starting Balance {formatSafeCurrency(opening.amount, currency)} on{" "}
						{opening.date}
					</p>
				)}
			</div>
			{entered !== undefined && latestSnapshot && (
				<Button
					type="button"
					variant="link"
					size="sm"
					className="h-auto p-0 text-xs"
					aria-label={`Use snapshot for ${account.name}`}
					disabled={control.disabled}
					onClick={() => {
						setProblem("");
						setDraft(null);
						control.onChange(account, undefined);
					}}
				>
					Use snapshot
				</Button>
			)}
		</div>
	);
}

import { useId } from "react";
import type { PayeeListItem } from "@/lib/contracts/ledger";
import { PayeeBadges } from "./payee-badges";
import { formatPayeeUses } from "./payee-uses";

/**
 * System Payees can't be merge sources, so a selected one must survive. Else
 * the most-used Payee is suggested.
 */
export function defaultMergeSurvivor(
	payees: PayeeListItem[],
): PayeeListItem | undefined {
	const system = payees.filter(({ isSystem }) => isSystem);
	if (system.length > 0) return system.length === 1 ? system[0] : undefined;
	return payees.reduce<PayeeListItem | undefined>(
		(best, payee) =>
			!best || payee.references.total > best.references.total ? payee : best,
		undefined,
	);
}

/** A Payee's name, System/Hidden pills and use count, as one row's contents. */
export function PayeeNameWithUses({ payee }: { payee: PayeeListItem }) {
	return (
		<>
			<span className="min-w-0 flex-1 truncate font-medium">{payee.name}</span>
			<PayeeBadges payee={payee} />
			<span className="shrink-0 text-muted-foreground">
				{formatPayeeUses(payee.references.total)}
			</span>
		</>
	);
}

/**
 * One radio per Payee to choose which survives a merge. When a System Payee is
 * among them, only System Payees can be chosen (they can't be merged away).
 */
export function PayeeSurvivorPicker({
	payees,
	survivorId,
	onSurvivorChange,
}: {
	payees: PayeeListItem[];
	survivorId: string | null;
	onSurvivorChange: (payeeId: string) => void;
}) {
	const groupName = useId();
	const hasSystem = payees.some(({ isSystem }) => isSystem);
	return payees.map((payee) => (
		<label
			key={payee.id}
			className="flex items-center gap-2 rounded-md px-2 py-1.5 has-[:disabled]:opacity-60"
		>
			<input
				type="radio"
				name={groupName}
				value={payee.id}
				checked={payee.id === survivorId}
				disabled={hasSystem && !payee.isSystem}
				onChange={() => onSurvivorChange(payee.id)}
			/>
			<PayeeNameWithUses payee={payee} />
		</label>
	));
}

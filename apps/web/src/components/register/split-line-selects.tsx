import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	type BudgetMode,
	crossBoundaryTransferRequiresCategory,
} from "@/lib/contracts/common";
import type { AccountSummary, PayeeSummary } from "@/lib/contracts/ledger";

const NONE = "__none__";

export function splitTransferRequiresCategory(
	mode: BudgetMode,
	source: AccountSummary | undefined,
	destination: AccountSummary | undefined,
) {
	return (
		!!source &&
		!!destination &&
		source.onBudget !== destination.onBudget &&
		crossBoundaryTransferRequiresCategory(mode)
	);
}

interface SplitSelectProps {
	value: string | null;
	onChange: (id: string | null) => void;
	ariaLabel: string;
	disabled?: boolean;
}

export function SplitPayeeSelect({
	value,
	onChange,
	ariaLabel,
	disabled,
	payees,
}: SplitSelectProps & { payees: PayeeSummary[] }) {
	const name = payees.find((payee) => payee.id === value)?.name;
	return (
		<Select
			value={value ?? NONE}
			disabled={disabled}
			onValueChange={(id) => {
				if (id !== null) onChange(id === NONE ? null : id);
			}}
		>
			<SelectTrigger aria-label={ariaLabel} className="w-full">
				<SelectValue>
					{name ?? (value ? "Unavailable Payee" : "No Payee")}
				</SelectValue>
			</SelectTrigger>
			<SelectContent>
				<SelectItem value={NONE}>No Payee</SelectItem>
				{payees.map((payee) => (
					<SelectItem key={payee.id} value={payee.id}>
						{payee.name}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

export function SplitTransferAccountSelect({
	value,
	onChange,
	ariaLabel,
	disabled,
	accounts,
	source,
}: SplitSelectProps & {
	accounts: AccountSummary[];
	source: AccountSummary | undefined;
}) {
	const destination = accounts.find((account) => account.id === value);
	const targets = accounts.filter(
		(account) => !account.closed && account.id !== source?.id,
	);
	const unavailable = value && !targets.some((account) => account.id === value);
	const label = destination
		? `${destination.name}${destination.closed ? " (Closed)" : ""}`
		: value
			? "Unavailable account"
			: "No transfer";
	return (
		<Select
			value={value ?? NONE}
			disabled={disabled}
			onValueChange={(id) => {
				if (id !== null) onChange(id === NONE ? null : id);
			}}
		>
			<SelectTrigger aria-label={ariaLabel} className="w-full">
				<SelectValue>{label}</SelectValue>
			</SelectTrigger>
			<SelectContent>
				<SelectItem value={NONE}>No transfer</SelectItem>
				{unavailable && (
					<SelectItem value={value} disabled>
						{label}
					</SelectItem>
				)}
				{targets.map((account) => (
					<SelectItem key={account.id} value={account.id}>
						{account.name}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

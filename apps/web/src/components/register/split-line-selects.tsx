import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import type { GridGroup } from "@/lib/contracts/budget";
import {
	type BudgetMode,
	crossBoundaryTransferRequiresCategory,
	isCrossBoundaryTransfer,
	isOpenTransferDestination,
} from "@/lib/contracts/common";
import type { AccountSummary, PayeeSummary } from "@/lib/contracts/ledger";
import { SplitCategorySelect } from "./split-category-select";

const NONE = "__none__";

export function splitTransferRequiresCategory(
	mode: BudgetMode,
	source: AccountSummary | undefined,
	destination: AccountSummary | undefined,
) {
	return (
		!!source &&
		!!destination &&
		isCrossBoundaryTransfer(source, destination) &&
		crossBoundaryTransferRequiresCategory(mode)
	);
}

export interface SplitClassification {
	categoryId: string | null;
	payeeId: string | null;
	transferAccountId: string | null;
}

export function SplitClassificationFields({
	line,
	onChange,
	accounts,
	source,
	budgetMode,
	groups,
	payees,
	label,
	nullCategoryLabel,
	disabled,
}: {
	line: SplitClassification;
	onChange: (patch: Partial<SplitClassification>) => void;
	accounts: AccountSummary[];
	source: AccountSummary | undefined;
	budgetMode: BudgetMode;
	groups: GridGroup[];
	payees: PayeeSummary[];
	label: string;
	nullCategoryLabel: string;
	disabled: boolean;
}) {
	return (
		<>
			<SplitPayeeSelect
				payees={payees}
				value={line.payeeId}
				onChange={(payeeId) => onChange({ payeeId })}
				ariaLabel={`${label} payee`}
				disabled={disabled}
			/>
			<SplitTransferAccountSelect
				accounts={accounts}
				source={source}
				value={line.transferAccountId}
				onChange={(transferAccountId) => onChange({ transferAccountId })}
				ariaLabel={`${label} transfer account`}
				disabled={disabled}
			/>
			<SplitCategorySelect
				groups={groups}
				categoryId={line.categoryId}
				onChange={(categoryId) => onChange({ categoryId })}
				ariaLabel={`${label} category`}
				nullLabel={nullCategoryLabel}
				required={splitTransferRequiresCategory(
					budgetMode,
					source,
					accounts.find((account) => account.id === line.transferAccountId),
				)}
				includeSelectedHiddenGroup
				disabled={disabled}
			/>
		</>
	);
}

interface SplitSelectProps {
	value: string | null;
	onChange: (id: string | null) => void;
	ariaLabel: string;
	disabled?: boolean;
}

function SplitPayeeSelect({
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
				{payees
					.filter((payee) => !payee.isHidden || payee.id === value)
					.map((payee) => (
						<SelectItem key={payee.id} value={payee.id}>
							{payee.name}
						</SelectItem>
					))}
			</SelectContent>
		</Select>
	);
}

function SplitTransferAccountSelect({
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
	const targets = accounts.filter((account) =>
		isOpenTransferDestination(source?.id, account),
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

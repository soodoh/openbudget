import { Fragment } from "react";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectSeparator,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	ACCOUNT_TYPE_LABELS,
	type AccountType,
	BUDGET_ACCOUNT_TYPES,
	INVESTMENT_ACCOUNT_TYPES,
	LOAN_ACCOUNT_TYPES,
	TRACKING_ACCOUNT_TYPES,
} from "@/lib/contracts/common";

const ACCOUNT_TYPE_GROUPS: readonly {
	label: string;
	types: readonly AccountType[];
}[] = [
	{ label: "Budget Accounts", types: BUDGET_ACCOUNT_TYPES },
	{ label: "Investment Accounts", types: INVESTMENT_ACCOUNT_TYPES },
	{ label: "Loan Accounts", types: LOAN_ACCOUNT_TYPES },
	{ label: "Tracking Accounts", types: TRACKING_ACCOUNT_TYPES },
];

/** Picks any account type, grouped by account family. */
export function AccountTypeSelect({
	value,
	onChange,
	id,
	"aria-label": ariaLabel,
	className,
	disabled,
}: {
	value: AccountType;
	onChange: (type: AccountType) => void;
	id?: string;
	"aria-label"?: string;
	className?: string;
	disabled?: boolean;
}) {
	return (
		<Select
			value={value}
			onValueChange={(next) => next && onChange(next)}
			items={ACCOUNT_TYPE_LABELS}
			disabled={disabled}
		>
			<SelectTrigger id={id} aria-label={ariaLabel} className={className}>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{ACCOUNT_TYPE_GROUPS.map(({ label, types }, index) => (
					<Fragment key={label}>
						{index > 0 && <SelectSeparator />}
						<SelectGroup>
							<SelectLabel>{label}</SelectLabel>
							{types.map((type) => (
								<SelectItem key={type} value={type}>
									{ACCOUNT_TYPE_LABELS[type]}
								</SelectItem>
							))}
						</SelectGroup>
					</Fragment>
				))}
			</SelectContent>
		</Select>
	);
}

import { useState } from "react";
import { Input } from "@/components/ui/input";
import {
	formatMinorForInput,
	getMinorUnitExponent,
	toMinorUnits,
} from "@/lib/currency";
import { cn } from "@/lib/utils";

/** The typed amount in minor units, or null until it parses. */
export function parseMoneyInput(
	text: string,
	currency: string,
	signed: boolean,
): number | null {
	const parsed = Number(text.replace(/[,$\s]/g, ""));
	if (!Number.isFinite(parsed) || (!signed && parsed < 0)) return null;
	const scaled = Number(
		(parsed * 10 ** getMinorUnitExponent(currency)).toFixed(6),
	);
	return Number.isInteger(scaled) ? toMinorUnits(parsed, currency) : null;
}

/**
 * An amount in major units, kept as typed until it parses. Positive only
 * unless `signed`. Shows the new amount when `value` changes from outside,
 * such as a fill-all action.
 */
export function MoneyInput({
	id,
	label,
	value,
	currency,
	onChange,
	readOnly = false,
	signed = false,
	className,
}: {
	id?: string;
	label: string;
	value: number;
	currency: string;
	onChange: (minor: number) => void;
	readOnly?: boolean;
	signed?: boolean;
	className?: string;
}) {
	const [text, setText] = useState(() => formatMinorForInput(value, currency));
	const [shownValue, setShownValue] = useState(value);
	if (value !== shownValue) {
		setShownValue(value);
		setText(formatMinorForInput(value, currency));
	}
	return (
		<Input
			id={id}
			aria-label={label}
			inputMode="decimal"
			value={text}
			readOnly={readOnly}
			onChange={(event) => {
				setText(event.target.value);
				const minor = parseMoneyInput(event.target.value, currency, signed);
				if (minor === null) return;
				setShownValue(minor);
				onChange(minor);
			}}
			className={cn("h-8 w-28 text-xs tabular-nums", className)}
		/>
	);
}

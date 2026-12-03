import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { CURATED_CURRENCIES } from "@/lib/currency";

const currencyNames = new Intl.DisplayNames("en-US", { type: "currency" });
const currencyItems = CURATED_CURRENCIES.map((value) => {
	const symbol =
		new Intl.NumberFormat("en-US", {
			style: "currency",
			currency: value,
			currencyDisplay: "narrowSymbol",
		})
			.formatToParts(0)
			.find((part) => part.type === "currency")?.value ?? value;
	return {
		value,
		label: `${value} — ${currencyNames.of(value) ?? value} (${symbol})`,
	};
});

export function CurrencySelect({
	id,
	value,
	onChange,
	disabled,
}: {
	id: string;
	value: string;
	onChange: (value: string) => void;
	disabled?: boolean;
}) {
	const items = currencyItems.some((item) => item.value === value)
		? currencyItems
		: [{ value, label: value }, ...currencyItems];
	return (
		<Select
			items={items}
			value={value}
			onValueChange={(code) => code && onChange(code)}
			disabled={disabled}
		>
			<SelectTrigger id={id} className="w-full">
				<SelectValue />
			</SelectTrigger>
			<SelectContent alignItemWithTrigger={false}>
				{items.map((item) => (
					<SelectItem key={item.value} value={item.value}>
						{item.label}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { getSupportedTimezones } from "@/lib/contracts/common";

const timezoneItems = getSupportedTimezones().map((value) => ({
	value,
	label: value,
}));

export function TimezoneSelect({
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
	const items = timezoneItems.some((item) => item.value === value)
		? timezoneItems
		: [{ value, label: value }, ...timezoneItems];
	return (
		<Select
			items={items}
			value={value}
			onValueChange={(zone) => zone && onChange(zone)}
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

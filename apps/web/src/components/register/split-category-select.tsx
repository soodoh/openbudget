import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import type { GridGroup } from "@/lib/contracts/budget";
import { findCategoryName } from "./register-constants";

const NO_CATEGORY = "__no_category__";

interface SplitCategorySelectProps {
	groups: GridGroup[];
	categoryId: string | null;
	onChange: (categoryId: string | null) => void;
	ariaLabel: string;
	nullLabel: string;
	required?: boolean;
	disabled?: boolean;
	includeSelectedHiddenGroup?: boolean;
}

export function SplitCategorySelect({
	groups,
	categoryId,
	onChange,
	ariaLabel,
	nullLabel,
	required,
	disabled,
	includeSelectedHiddenGroup,
}: SplitCategorySelectProps) {
	return (
		<Select
			value={categoryId ?? NO_CATEGORY}
			onValueChange={(value) => {
				if (value !== null) onChange(value === NO_CATEGORY ? null : value);
			}}
			disabled={disabled}
		>
			<SelectTrigger
				aria-label={ariaLabel}
				aria-required={required}
				className="w-full"
			>
				<SelectValue>
					{categoryId
						? (findCategoryName(groups, categoryId) ?? "Unknown Category")
						: nullLabel}
				</SelectValue>
			</SelectTrigger>
			<SelectContent>
				{!required && <SelectItem value={NO_CATEGORY}>{nullLabel}</SelectItem>}
				{groups
					.filter(
						(group) =>
							!group.isHidden ||
							(includeSelectedHiddenGroup &&
								group.categories.some((cat) => cat.id === categoryId)),
					)
					.map((group) => (
						<SelectGroup key={group.id}>
							<SelectLabel>{group.name}</SelectLabel>
							{group.categories
								.filter(
									(cat) =>
										(!group.isHidden && !cat.isHidden) || cat.id === categoryId,
								)
								.map((cat) => (
									<SelectItem key={cat.id} value={cat.id}>
										{cat.name}
									</SelectItem>
								))}
						</SelectGroup>
					))}
			</SelectContent>
		</Select>
	);
}

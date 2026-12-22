import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	type BudgetMode,
	DASHBOARD_LANDING_TAB_LABELS,
	DASHBOARD_LANDING_TABS,
	type DashboardLandingTab,
} from "@/lib/contracts/common";
import { formatAutoLandingTabLabel } from "@/lib/contracts/dashboard";
import { cn } from "@/lib/utils";

export function DefaultLandingTabSelect({
	id,
	mode,
	value,
	disabled,
	ariaDescribedBy,
	className,
	onChange,
}: {
	id: string;
	mode: BudgetMode;
	value: DashboardLandingTab;
	disabled?: boolean;
	ariaDescribedBy?: string;
	className?: string;
	onChange: (value: DashboardLandingTab) => void;
}): React.ReactElement {
	const autoLabel = formatAutoLandingTabLabel(mode);
	const items = DASHBOARD_LANDING_TABS.map((tab) => ({
		value: tab,
		label: tab === "auto" ? autoLabel : DASHBOARD_LANDING_TAB_LABELS[tab],
	}));

	return (
		<Select
			items={items}
			value={value}
			disabled={disabled}
			onValueChange={(next) => {
				if (next && next !== value) {
					onChange(next as DashboardLandingTab);
				}
			}}
		>
			<SelectTrigger
				id={id}
				aria-describedby={ariaDescribedBy}
				className={cn("w-full", className)}
			>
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

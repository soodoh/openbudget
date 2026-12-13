import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { SavedFocusedView } from "@/lib/contracts/focused-views";
import { cn } from "@/lib/utils";
import {
	type FocusedViewGroupOption,
	FocusedViewManager,
} from "./focused-view-manager";

export interface FocusedViewsToolbarProps<BuiltInId extends string> {
	budgetId: string;
	groups: readonly FocusedViewGroupOption[];
	builtInViews: readonly BuiltInId[];
	builtInLabels: Readonly<Record<BuiltInId, string>>;
	view: BuiltInId | { savedViewId: string };
	onViewChange: (view: BuiltInId | { savedViewId: string }) => void;
	savedViews?: SavedFocusedView[];
	showSavedViews?: boolean;
	ariaLabel?: string;
	readOnly: boolean;
	search: string;
	onSearchChange: (search: string) => void;
	className?: string;
	searchClassName?: string;
	children?: React.ReactNode;
}

export function FocusedViewsToolbar<BuiltInId extends string>({
	budgetId,
	groups,
	builtInViews,
	builtInLabels,
	view,
	onViewChange,
	savedViews,
	showSavedViews = true,
	ariaLabel = "Focused Views",
	readOnly,
	search,
	onSearchChange,
	className,
	searchClassName,
	children,
}: FocusedViewsToolbarProps<BuiltInId>) {
	const viewOptions: {
		key: string;
		label: string;
		active: boolean;
		value: BuiltInId | { savedViewId: string };
	}[] = [
		...builtInViews.map((id) => ({
			key: id,
			label: builtInLabels[id],
			active: view === id,
			value: id,
		})),
		...(showSavedViews ? (savedViews ?? []) : []).map(({ id, name }) => ({
			key: id,
			label: name,
			active: typeof view !== "string" && view.savedViewId === id,
			value: { savedViewId: id },
		})),
	];

	return (
		<div className={cn("flex flex-wrap items-center gap-2", className)}>
			<fieldset
				aria-label={ariaLabel}
				className="flex flex-wrap items-center gap-1"
			>
				{viewOptions.map((option) => (
					<Button
						key={option.key}
						type="button"
						variant={option.active ? "secondary" : "outline"}
						size="sm"
						className="rounded-full"
						aria-pressed={option.active}
						onClick={() => onViewChange(option.value)}
					>
						{option.label}
					</Button>
				))}
				{showSavedViews && (
					<FocusedViewManager
						budgetId={budgetId}
						groups={groups}
						views={savedViews}
						readOnly={readOnly}
					/>
				)}
			</fieldset>
			<Input
				type="search"
				aria-label="Search categories"
				placeholder="Search categories"
				value={search}
				onChange={(event) => onSearchChange(event.target.value)}
				className={cn("min-w-28 flex-1", searchClassName)}
			/>
			{children}
		</div>
	);
}

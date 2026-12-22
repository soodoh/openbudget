import { Eye, EyeOff, RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type {
	BudgetMode,
	DashboardLandingTab,
	DashboardWidgetId,
} from "@/lib/contracts/common";
import type { DashboardWidgetMeta } from "@/lib/contracts/dashboard";
import { cn } from "@/lib/utils";
import { DefaultLandingTabSelect } from "./default-landing-tab-select";

export function DashboardWidgetDock({
	id,
	mode,
	widgets,
	defaultLandingTab,
	saving,
	onToggleWidget,
	onChangeLandingTab,
	onResetDefaults,
	onClose,
}: {
	id: string;
	mode: BudgetMode;
	widgets: DashboardWidgetMeta[];
	defaultLandingTab: DashboardLandingTab;
	saving: boolean;
	onToggleWidget: (widgetId: DashboardWidgetId) => void;
	onChangeLandingTab: (tab: DashboardLandingTab) => void;
	onResetDefaults: () => void;
	onClose: () => void;
}): React.ReactElement {
	const visibleCount = widgets.filter((widget) => widget.visible).length;

	return (
		<section
			id={id}
			aria-label="Widget Dock"
			className="space-y-3 rounded-xl border border-border bg-muted/35 p-4"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="text-xs">
					<span className="font-semibold">
						Widgets ({visibleCount} of {widgets.length} shown)
					</span>
					<span className="ml-1.5 text-muted-foreground">
						· Personal layout for this budget
					</span>
				</div>
				<div className="flex items-center gap-1.5">
					<Button
						type="button"
						size="xs"
						variant="ghost"
						disabled={saving}
						onClick={onResetDefaults}
						className="gap-1"
					>
						<RotateCcw className="size-3" />
						Reset Mode Defaults
					</Button>
					<Button
						type="button"
						size="icon-xs"
						variant="ghost"
						onClick={onClose}
						aria-label="Close Widget Dock"
					>
						<X className="size-3.5" />
					</Button>
				</div>
			</div>

			<div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
				<div className="flex flex-wrap gap-1.5">
					{widgets.map((widget) => (
						<button
							key={widget.id}
							type="button"
							aria-pressed={widget.visible}
							disabled={saving}
							onClick={() => onToggleWidget(widget.id)}
							className={cn(
								"inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50",
								widget.visible
									? "border-primary bg-primary text-primary-foreground"
									: "border-border bg-background text-muted-foreground hover:text-foreground",
							)}
						>
							{widget.visible ? (
								<Eye aria-hidden="true" className="size-3" />
							) : (
								<EyeOff aria-hidden="true" className="size-3" />
							)}
							{widget.label}
						</button>
					))}
				</div>

				<div className="w-full space-y-1 sm:w-56">
					<Label
						htmlFor="dashboard-dock-landing-tab"
						className="text-[11px] text-muted-foreground"
					>
						Default Landing Tab
					</Label>
					<DefaultLandingTabSelect
						id="dashboard-dock-landing-tab"
						mode={mode}
						value={defaultLandingTab}
						disabled={saving}
						onChange={onChangeLandingTab}
					/>
				</div>
			</div>
		</section>
	);
}

import { createContext, use } from "react";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import type { ReportDrillDownTargetInput } from "@/lib/contracts/report-drill-down";
import { cn } from "@/lib/utils";

/** A report figure whose transactions the drill-down drawer can list. */
export interface ReportFigureSource {
	/** The button's DOM id, where focus returns when the drawer closes. */
	id: string;
	/** What the figure is, without its amount. */
	title: string;
	target: ReportDrillDownTargetInput;
	/**
	 * The DOM id of a chart to keep in view above the drawer, wherever the figure
	 * is; without one, the figure itself is kept in view.
	 */
	chartId?: string;
}

/** Sets the drawer's height, for it and for what has to stay clear of it. */
export const DRAWER_HEIGHT = "[--report-drawer-height:max(45svh,14rem)]";

/**
 * Sets how much of the window's top the command bar covers: its height, or
 * nothing on a short viewport, where it scrolls away with the page.
 */
export const BAR_CLEARANCE =
	"[--report-bar-clearance:var(--report-bar-height,6rem)] short-viewport:[--report-bar-clearance:0px]";

/** Keeps what the drawer scrolls to clear of the command bar and the drawer. */
export const CLEAR_OF_DRAWER =
	"scroll-mt-[calc(var(--report-bar-clearance)+1rem)] scroll-mb-[calc(var(--report-drawer-height)+1rem)]";

/** Opens the drawer, and names the figure it is showing. */
export const ReportDrillDownContext = createContext<{
	openId: string | null;
	open: (figure: ReportFigureSource) => void;
}>({ openId: null, open: () => {} });

/** What makes a button open the drawer for a figure. */
export function useReportFigureButton() {
	const { openId, open } = use(ReportDrillDownContext);
	return (figure: ReportFigureSource) => ({
		description: `Show transactions for ${figure.title}`,
		props: {
			id: figure.id,
			"aria-current": openId === figure.id || undefined,
			onClick: () => open(figure),
			className: openId !== null ? CLEAR_OF_DRAWER : undefined,
		},
	});
}

/**
 * A figure that opens the drill-down drawer. A zero `amount` has nothing to
 * list, so it renders as plain content; leave `amount` out when a zero can still
 * have transactions behind it. `tooltip` shows on hover and focus.
 */
export function ReportFigure({
	id,
	title,
	target,
	amount,
	tooltip,
	className,
	children,
	...props
}: ReportFigureSource & {
	amount?: number;
	tooltip?: React.ReactNode;
} & Pick<
		React.ComponentProps<"button">,
		"aria-label" | "className" | "style" | "children"
	>) {
	const figureButton = useReportFigureButton();
	if (amount === 0) return children;
	const {
		description,
		props: { className: scrollClass, ...figureProps },
	} = figureButton({ id, title, target });
	const button = (
		<button
			type="button"
			// The browser's own tooltip would cover ours.
			{...(tooltip
				? { "aria-description": description }
				: { title: description })}
			{...figureProps}
			className={cn(
				"cursor-pointer rounded-sm outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
				// Text figures; a chart bar has no children to underline.
				children != null &&
					"underline decoration-muted-foreground/60 decoration-dotted underline-offset-4 hover:decoration-solid aria-[current=true]:decoration-solid",
				scrollClass,
				className,
			)}
			{...props}
		>
			{children}
		</button>
	);
	if (!tooltip) return button;
	return (
		<Tooltip>
			<TooltipTrigger render={button} />
			<TooltipContent>{tooltip}</TooltipContent>
		</Tooltip>
	);
}

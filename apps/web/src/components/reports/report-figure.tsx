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
}

/** Opens the drawer, and names the figure it is showing. */
export const ReportDrillDownContext = createContext<{
	openId: string | null;
	open: (figure: ReportFigureSource) => void;
}>({ openId: null, open: () => {} });

/** What makes a button open the drawer for a figure. */
export function useReportFigureButton() {
	const { openId, open } = use(ReportDrillDownContext);
	return ({ id, title, target }: ReportFigureSource) => ({
		description: `Show transactions for ${title}`,
		props: {
			id,
			"aria-current": openId === id || undefined,
			onClick: () => open({ id, title, target }),
			// Keeps a focused figure clear of the command bar and the drawer.
			className:
				openId !== null
					? "scroll-mt-28 scroll-mb-[calc(45svh+1rem)]"
					: undefined,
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

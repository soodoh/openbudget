import { createContext, use } from "react";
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

/** Keeps a focused figure clear of the command bar and the open drawer. */
export const reportFigureScrollClass =
	"scroll-mt-28 scroll-mb-[calc(45svh+1rem)]";

/**
 * A figure that opens the drill-down drawer. A zero has nothing to list, so it
 * renders as plain content.
 */
export function ReportFigure({
	id,
	title,
	target,
	amount,
	className,
	children,
	...props
}: ReportFigureSource & { amount: number } & Pick<
		React.ComponentProps<"button">,
		"aria-label" | "className" | "style" | "children"
	>) {
	const { openId, open } = use(ReportDrillDownContext);
	if (amount === 0) return children;
	return (
		<button
			type="button"
			id={id}
			title={`Show transactions for ${title}`}
			aria-current={openId === id || undefined}
			onClick={() => open({ id, title, target })}
			className={cn(
				"cursor-pointer rounded-sm outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
				// Text figures; a chart bar has no children to underline.
				children != null &&
					"underline decoration-muted-foreground/60 decoration-dotted underline-offset-4 hover:decoration-solid aria-[current=true]:decoration-solid",
				openId !== null && reportFigureScrollClass,
				className,
			)}
			{...props}
		>
			{children}
		</button>
	);
}

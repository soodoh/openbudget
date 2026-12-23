import { type KeyboardEvent, type ReactElement, use, useMemo } from "react";
import {
	layOutCashFlow,
	type PlacedLink,
	type PlacedNode,
	SANKEY_LABEL_HEIGHT,
	SANKEY_LABEL_WIDTH,
	SANKEY_NODE_WIDTH,
	SANKEY_WIDTH,
} from "@/components/reports/cash-flow-layout";
import {
	CLEAR_OF_DRAWER,
	ReportDrillDownContext,
	useReportFigureButton,
} from "@/components/reports/report-figure";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import type { CashFlowReport } from "@/lib/contracts/cash-flow";
import { formatReportPercent } from "@/lib/contracts/report-presentation";
import { cn } from "@/lib/utils";

export const CASH_FLOW_DIAGRAM_ID = "cash-flow-diagram";

const LABEL_GAP = 10;
/** About what fits beside a node; the tooltip and accessible name have it all. */
const LABEL_LENGTH = 29;
/** About what fits above a node when inner columns stand side by side. */
const NARROW_LABEL_LENGTH = 16;

const bandId = (id: string) => `cash-flow-band-${id}`;

function shortLabel(label: string, length: number): string {
	const characters = [...label];
	return characters.length > length
		? `${characters
				.slice(0, length - 1)
				.join("")
				.trimEnd()}…`
		: label;
}

/** What a band shows when it is pointed at, and what screen readers call it. */
function describeBand(
	{ label, amount, transactionCount }: PlacedNode | PlacedLink,
	share: string,
	money: (amount: number) => string,
) {
	const count = `${transactionCount} ${transactionCount === 1 ? "transaction" : "transactions"}`;
	return {
		name: `${label}: ${money(amount)}, ${share} of flow, ${count}`,
		figure: `${money(amount)} · ${share} of flow`,
		count,
	};
}

/**
 * The Cash Flow Report as a Sankey diagram: income on the left, through the Cash
 * Pool and any Flex Buckets or Category Groups, to spending and Net Savings on
 * the right. Pointing at a node or ribbon, or focusing it, dims everything it
 * isn't directly part of, and clicking it opens its transactions. The diagram is
 * smaller while they are open, and scrolls if it still doesn't fit above them.
 */
export function CashFlowSankey({
	report: { nodes, links, totalFlow },
	headings,
	money,
	activeId,
	onActiveChange,
}: {
	report: Pick<CashFlowReport, "nodes" | "links" | "totalFlow">;
	/** What the first and last columns list. */
	headings: { first: string; last: string };
	money: (amount: number) => string;
	/** The node or ribbon pointed at, here or in the Flow Breakdown. */
	activeId: string | null;
	onActiveChange: (id: string | null) => void;
}) {
	const { openId } = use(ReportDrillDownContext);
	const compact = openId !== null;
	const figureButton = useReportFigureButton();
	const layout = useMemo(
		() => layOutCashFlow(nodes, links, { compact }),
		[nodes, links, compact],
	);
	const related = relatedIds(layout.links, activeId);
	// A new report may no longer have what was pointed at.
	const dims =
		activeId !== null &&
		[...layout.nodes, ...layout.links].some(({ id }) => id === activeId);
	/** Pointed at, or the one whose transactions are open. */
	const isLit = (id: string) => activeId === id || openId === bandId(id);
	const band = ({ id, label, drillDown }: PlacedNode | PlacedLink) => {
		const { description, props } = figureButton({
			id: bandId(id),
			title: label,
			target: drillDown,
			chartId: CASH_FLOW_DIAGRAM_ID,
		});
		return {
			...props,
			role: "button",
			tabIndex: 0,
			"aria-description": description,
			className: cn(
				"cursor-pointer outline-none transition-opacity motion-reduce:transition-none",
				dims && !related.has(id) && "opacity-20",
			),
			onKeyDown: (event: KeyboardEvent) => {
				if (event.key !== "Enter" && event.key !== " ") return;
				// Space would scroll the page.
				event.preventDefault();
				props.onClick();
			},
			onPointerEnter: () => onActiveChange(id),
			onPointerLeave: () => onActiveChange(null),
			onFocus: () => onActiveChange(id),
			onBlur: () => onActiveChange(null),
		};
	};
	const lastColumn = Math.max(...layout.nodes.map(({ column }) => column));

	return (
		<div
			id={CASH_FLOW_DIAGRAM_ID}
			className={cn(
				"overflow-x-auto",
				compact && [
					CLEAR_OF_DRAWER,
					"max-h-[max(8rem,calc(55svh-var(--report-bar-height,6rem)-2rem))] overflow-y-auto",
				],
			)}
		>
			{/* biome-ignore lint/a11y/useSemanticElements: an SVG is no fieldset. */}
			<svg
				role="group"
				aria-label="Cash flow diagram"
				viewBox={`0 0 ${SANKEY_WIDTH} ${layout.height}`}
				className={cn(
					"h-auto w-full min-w-[640px]",
					// No larger than its own units, so more of it fits.
					compact && "mx-auto max-w-[720px]",
				)}
			>
				<g className="fill-muted-foreground text-[11px] font-medium">
					<text x={0} y={12}>
						{headings.first}
					</text>
					<text x={SANKEY_WIDTH} y={12} textAnchor="end">
						{headings.last}
					</text>
				</g>
				{layout.links.map((link) => {
					const description = describeBand(
						link,
						formatReportPercent(link.amount / totalFlow),
						money,
					);
					return (
						<BandTooltip
							key={link.id}
							label={link.label}
							description={description}
							trigger={
								<path
									{...band(link)}
									aria-label={description.name}
									d={link.path}
									fill={link.color}
									fillOpacity={isLit(link.id) ? 0.6 : 0.35}
								/>
							}
						/>
					);
				})}
				{layout.nodes.map((node) => {
					const description = describeBand(
						node,
						formatReportPercent(node.percentOfFlow / 100),
						money,
					);
					return (
						<BandTooltip
							key={node.id}
							label={node.label}
							description={description}
							trigger={
								<g {...band(node)} aria-label={description.name}>
									<rect
										x={node.x}
										y={node.y}
										width={SANKEY_NODE_WIDTH}
										height={node.height}
										fill={node.color}
										className={cn(
											isLit(node.id) && "stroke-foreground stroke-2",
										)}
									/>
									<NodeLabel
										node={node}
										side={
											node.column === 0
												? "left"
												: node.column === lastColumn
													? "right"
													: "above"
										}
										// A lone inner column has the room of an outer one.
										aboveLength={
											lastColumn > 2 ? NARROW_LABEL_LENGTH : LABEL_LENGTH
										}
										figure={`${money(node.amount)} · ${formatReportPercent(node.percentOfFlow / 100)}`}
									/>
								</g>
							}
						/>
					);
				})}
			</svg>
		</div>
	);
}

/** What stays bright beside `id`: its ribbons, and the nodes they join. */
function relatedIds(links: PlacedLink[], id: string | null): Set<string> {
	return new Set(
		links
			.filter((link) =>
				[link.id, link.sourceId, link.targetId].some((part) => part === id),
			)
			.flatMap((link) => [link.id, link.sourceId, link.targetId])
			.concat(id ?? []),
	);
}

function BandTooltip({
	label,
	description,
	trigger,
}: {
	label: string;
	description: ReturnType<typeof describeBand>;
	trigger: ReactElement;
}) {
	return (
		<Tooltip>
			<TooltipTrigger delay={0} render={trigger} />
			<TooltipContent
				data-testid="cash-flow-tooltip"
				className="pointer-events-none"
			>
				<div className="space-y-0.5 tabular-nums">
					<p className="font-medium">{label} </p>
					<p>{description.figure} </p>
					<p>{description.count}</p>
				</div>
			</TooltipContent>
		</Tooltip>
	);
}

function NodeLabel({
	node: { label, x, y, height },
	side,
	figure,
	aboveLength,
}: {
	node: PlacedNode;
	side: "left" | "right" | "above";
	figure: string;
	aboveLength: number;
}) {
	const middle = y + height / 2;
	const place = {
		left: { x: x - LABEL_GAP, y: middle, textAnchor: "end" as const },
		right: {
			x: x + SANKEY_NODE_WIDTH + LABEL_GAP,
			y: middle,
			textAnchor: "start" as const,
		},
		above: {
			x: x + SANKEY_NODE_WIDTH / 2,
			y: y - 17,
			textAnchor: "middle" as const,
		},
	}[side];
	const hitHeight = Math.max(height, SANKEY_LABEL_HEIGHT);
	return (
		<>
			<text textAnchor={place.textAnchor} className="tabular-nums">
				<tspan
					x={place.x}
					y={place.y - 3}
					className="fill-foreground text-[12px] font-medium"
				>
					{shortLabel(label, side === "above" ? aboveLength : LABEL_LENGTH)}
				</tspan>
				<tspan
					x={place.x}
					y={place.y + 11}
					className="fill-muted-foreground text-[11px]"
				>
					{figure}
				</tspan>
			</text>
			{/* Pointing anywhere beside the band counts, so a thin one is easy to hit. */}
			{side !== "above" && (
				<rect
					x={side === "left" ? 0 : x}
					y={middle - hitHeight / 2}
					width={SANKEY_LABEL_WIDTH + SANKEY_NODE_WIDTH}
					height={hitHeight}
					fill="transparent"
				/>
			)}
		</>
	);
}

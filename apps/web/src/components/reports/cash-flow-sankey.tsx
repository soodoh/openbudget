import { type ReactElement, useMemo, useState } from "react";
import {
	layOutCashFlow,
	type PlacedLink,
	type PlacedNode,
	SANKEY_LABEL_HEIGHT,
	SANKEY_LABEL_WIDTH,
	SANKEY_NODE_WIDTH,
} from "@/components/reports/cash-flow-layout";
import {
	Tooltip,
	TooltipContent,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import type { CashFlowReport } from "@/lib/contracts/cash-flow";
import { formatReportPercent } from "@/lib/contracts/report-presentation";
import { cn } from "@/lib/utils";

const LABEL_GAP = 10;
/** About what fits beside a node; the tooltip and accessible name have it all. */
const LABEL_LENGTH = 29;

function shortLabel(label: string): string {
	const characters = [...label];
	return characters.length > LABEL_LENGTH
		? `${characters.slice(0, LABEL_LENGTH - 1).join("")}…`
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
 * Pool and any Flex Buckets, to spending and Net Savings on the right. Pointing at a node or ribbon,
 * or focusing a node, dims everything it isn't directly part of.
 */
export function CashFlowSankey({
	report: { nodes, links, totalFlow },
	headings,
	money,
}: {
	report: Pick<CashFlowReport, "nodes" | "links" | "totalFlow">;
	/** What the first and last columns list. */
	headings: { first: string; last: string };
	money: (amount: number) => string;
}) {
	const layout = useMemo(() => layOutCashFlow(nodes, links), [nodes, links]);
	const [activeId, setActiveId] = useState<string | null>(null);
	const related = relatedIds(layout.links, activeId);
	// A new report may no longer have what was pointed at.
	const dims =
		activeId !== null &&
		[...layout.nodes, ...layout.links].some(({ id }) => id === activeId);
	const band = (id: string) => ({
		className: cn(
			"outline-none transition-opacity motion-reduce:transition-none",
			dims && !related.has(id) && "opacity-20",
		),
		onPointerEnter: () => setActiveId(id),
		onPointerLeave: () => setActiveId(null),
	});
	const lastColumn = Math.max(...layout.nodes.map(({ column }) => column));

	return (
		<div className="overflow-x-auto">
			{/* biome-ignore lint/a11y/useSemanticElements: an SVG is no fieldset. */}
			<svg
				role="group"
				aria-label="Cash flow diagram"
				viewBox={`0 0 ${layout.width} ${layout.height}`}
				className="h-auto w-full"
				// Any narrower and the labels are too small, so it scrolls instead.
				style={{ minWidth: Math.round((layout.width * 8) / 9) }}
			>
				<g className="fill-muted-foreground text-[11px] font-medium">
					<text x={0} y={12}>
						{headings.first}
					</text>
					<text x={layout.width} y={12} textAnchor="end">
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
								// biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: it only describes itself.
								<path
									{...band(link.id)}
									role="img"
									aria-label={description.name}
									d={link.path}
									fill={link.color}
									fillOpacity={activeId === link.id ? 0.6 : 0.35}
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
								// biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: it only describes itself.
								<g
									{...band(node.id)}
									role="img"
									aria-label={description.name}
									tabIndex={0}
									onFocus={() => setActiveId(node.id)}
									onBlur={() => setActiveId(null)}
								>
									<rect
										x={node.x}
										y={node.y}
										width={SANKEY_NODE_WIDTH}
										height={node.height}
										fill={node.color}
										className={cn(
											activeId === node.id && "stroke-foreground stroke-2",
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
}: {
	node: PlacedNode;
	side: "left" | "right" | "above";
	figure: string;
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
					{shortLabel(label)}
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

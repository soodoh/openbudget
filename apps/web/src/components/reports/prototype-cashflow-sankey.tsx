/**
 * THROWAWAY PROTOTYPE COMPONENT — do not merge to main.
 * Pure, dependency-free SVG Sankey diagram + 3 responsive mobile flow visualizations
 * for Cash Flow Report validation (ticket #37).
 */
import {
	ArrowDown,
	ArrowRight,
	ChevronRight,
	Layers,
	Sparkles,
} from "lucide-react";
import { useMemo, useState } from "react";
import type {
	CashFlowComputation,
	DrillDownSelection,
	SankeyLinkData,
	SankeyNodeData,
} from "@/components/reports/prototype-cashflow-data";
import { cn } from "@/lib/utils";

export function formatMoney(
	cents: number,
	hideAmounts: boolean,
	options?: { signed?: boolean; compact?: boolean },
): string {
	if (hideAmounts) return "••••";
	const abs = Math.abs(cents) / 100;
	const sign = cents < 0 ? "-" : options?.signed && cents > 0 ? "+" : "";
	if (options?.compact && abs >= 1000) {
		const k = abs / 1000;
		return `${sign}$${k >= 100 ? k.toFixed(0) : k.toFixed(1)}k`;
	}
	return `${sign}$${abs.toLocaleString("en-US", {
		minimumFractionDigits: abs % 1 === 0 ? 0 : 2,
		maximumFractionDigits: 2,
	})}`;
}

export function formatPercent(pct: number, hideAmounts: boolean): string {
	if (hideAmounts) return "••%";
	return `${pct.toFixed(1)}%`;
}

interface PositionedNode extends SankeyNodeData {
	x: number;
	y: number;
	width: number;
	height: number;
}

interface PositionedLink extends SankeyLinkData {
	path: string;
	thickness: number;
	midX: number;
	midY: number;
}

interface SankeyCanvasProps {
	cashFlow: CashFlowComputation;
	hideAmounts: boolean;
	height?: number;
	compact?: boolean;
	focusedGroupId?: string | null;
	externalHoverId?: string | null;
	onHoverIdChange?: (id: string | null) => void;
	onSelectDrillDown: (sel: DrillDownSelection) => void;
	onFocusGroup?: (groupId: string | null) => void;
}

export function CashFlowSankeyDiagram({
	cashFlow,
	hideAmounts,
	height = 460,
	compact = false,
	focusedGroupId = null,
	externalHoverId = null,
	onHoverIdChange,
	onSelectDrillDown,
	onFocusGroup,
}: SankeyCanvasProps) {
	const [internalHoverId, setInternalHoverId] = useState<string | null>(null);
	const hoveredId = externalHoverId ?? internalHoverId;

	function setHover(id: string | null) {
		setInternalHoverId(id);
		onHoverIdChange?.(id);
	}

	// Optional group focus filter (used in Variant C)
	const { activeNodes, activeLinks } = useMemo(() => {
		if (!focusedGroupId) {
			return { activeNodes: cashFlow.nodes, activeLinks: cashFlow.links };
		}
		const keepNodeIds = new Set<string>(["pool:cash-flow"]);
		for (const n of cashFlow.nodes) {
			if (n.column === 0 || n.groupId === focusedGroupId) {
				keepNodeIds.add(n.id);
			}
		}
		const filteredLinks = cashFlow.links.filter(
			(l) => keepNodeIds.has(l.sourceId) && keepNodeIds.has(l.targetId),
		);
		const filteredNodes = cashFlow.nodes.filter((n) => keepNodeIds.has(n.id));
		return { activeNodes: filteredNodes, activeLinks: filteredLinks };
	}, [cashFlow.links, cashFlow.nodes, focusedGroupId]);

	const layout = useMemo(() => {
		const maxCol = activeNodes.reduce((m, n) => Math.max(m, n.column), 0);
		const colCount = maxCol + 1;
		const viewWidth = colCount >= 4 ? 980 : 860;
		const topPad = 34;
		const bottomPad = 20;
		const usableHeight = height - topPad - bottomPad;
		const leftMargin = compact ? 132 : 168;
		const rightMargin = compact ? 148 : 186;
		const nodeWidth = 14;
		const innerWidth = viewWidth - leftMargin - rightMargin - nodeWidth;

		const colX = (col: number) =>
			colCount <= 1
				? leftMargin
				: leftMargin + (innerWidth * col) / (colCount - 1);

		// Group nodes by column
		const byCol = new Map<number, SankeyNodeData[]>();
		for (const n of activeNodes) {
			const arr = byCol.get(n.column) ?? [];
			arr.push(n);
			byCol.set(n.column, arr);
		}

		// Compute unified scale so flow heights remain visually proportional across columns
		let scale = Infinity;
		for (const [, list] of byCol.entries()) {
			const sum = list.reduce((s, n) => s + Math.max(n.valueCents, 1), 0);
			const gap = list.length > 8 ? 8 : 14;
			const avail = Math.max(
				80,
				usableHeight - gap * Math.max(0, list.length - 1),
			);
			if (sum > 0) {
				scale = Math.min(scale, avail / sum);
			}
		}
		if (!Number.isFinite(scale)) scale = 0.0003;

		const positionedNodes: PositionedNode[] = [];
		const nodeMap = new Map<string, PositionedNode>();

		for (let col = 0; col < colCount; col++) {
			const list = byCol.get(col) ?? [];
			const gap = list.length > 8 ? 8 : 14;
			const rawHeights = list.map((n) => Math.max(12, n.valueCents * scale));
			const totalStack =
				rawHeights.reduce((s, h) => s + h, 0) +
				gap * Math.max(0, list.length - 1);
			// If min-height inflation exceeded usableHeight, compress proportionally
			const compress =
				totalStack > usableHeight ? usableHeight / totalStack : 1;
			const actualTotal = totalStack * compress;
			let curY = topPad + Math.max(0, (usableHeight - actualTotal) / 2);

			list.forEach((n, i) => {
				const h = Math.max(10, (rawHeights[i] ?? 12) * compress);
				const pn: PositionedNode = {
					...n,
					x: colX(col),
					y: curY,
					width: nodeWidth,
					height: h,
				};
				positionedNodes.push(pn);
				nodeMap.set(n.id, pn);
				curY += h + gap * compress;
			});
		}

		// Track ribbon offsets out of sources and into targets
		const srcOffsets = new Map<string, number>();
		const tgtOffsets = new Map<string, number>();
		const srcTotal = new Map<string, number>();
		const tgtTotal = new Map<string, number>();

		for (const l of activeLinks) {
			srcTotal.set(l.sourceId, (srcTotal.get(l.sourceId) ?? 0) + l.valueCents);
			tgtTotal.set(l.targetId, (tgtTotal.get(l.targetId) ?? 0) + l.valueCents);
		}

		// Sort links by source Y then target Y to minimize crossings
		const sortedLinks = [...activeLinks].sort((a, b) => {
			const sa = nodeMap.get(a.sourceId);
			const sb = nodeMap.get(b.sourceId);
			if (sa && sb && sa.y !== sb.y) return sa.y - sb.y;
			const ta = nodeMap.get(a.targetId);
			const tb = nodeMap.get(b.targetId);
			return (ta?.y ?? 0) - (tb?.y ?? 0);
		});

		const positionedLinks: PositionedLink[] = [];
		for (const link of sortedLinks) {
			const src = nodeMap.get(link.sourceId);
			const tgt = nodeMap.get(link.targetId);
			if (!src || !tgt) continue;

			const sTotal = Math.max(1, srcTotal.get(src.id) ?? src.valueCents);
			const tTotal = Math.max(1, tgtTotal.get(tgt.id) ?? tgt.valueCents);
			const sThick = (link.valueCents / sTotal) * src.height;
			const tThick = (link.valueCents / tTotal) * tgt.height;

			const sOff = srcOffsets.get(src.id) ?? 0;
			const tOff = tgtOffsets.get(tgt.id) ?? 0;
			srcOffsets.set(src.id, sOff + sThick);
			tgtOffsets.set(tgt.id, tOff + tThick);

			const x0 = src.x + src.width;
			const x1 = tgt.x;
			const cpx = (x0 + x1) / 2;

			const y0Top = src.y + sOff;
			const y0Bot = y0Top + Math.max(2, sThick);
			const y1Top = tgt.y + tOff;
			const y1Bot = y1Top + Math.max(2, tThick);

			// Filled ribbon band so varying source/target heights stay watertight
			const path = [
				`M ${x0} ${y0Top}`,
				`C ${cpx} ${y0Top}, ${cpx} ${y1Top}, ${x1} ${y1Top}`,
				`L ${x1} ${y1Bot}`,
				`C ${cpx} ${y1Bot}, ${cpx} ${y0Bot}, ${x0} ${y0Bot}`,
				"Z",
			].join(" ");

			positionedLinks.push({
				...link,
				path,
				thickness: (sThick + tThick) / 2,
				midX: cpx,
				midY: (y0Top + y0Bot + y1Top + y1Bot) / 4,
			});
		}

		return {
			viewWidth,
			colCount,
			colX,
			nodeWidth,
			nodes: positionedNodes,
			links: positionedLinks,
		};
	}, [activeLinks, activeNodes, compact, height]);

	// Connected set for hover focus highlighting
	const highlightedIds = useMemo(() => {
		if (!hoveredId) return null;
		const set = new Set<string>([hoveredId]);
		const matchingLink = layout.links.find((l) => l.id === hoveredId);
		if (matchingLink) {
			set.add(matchingLink.sourceId);
			set.add(matchingLink.targetId);
			return set;
		}
		// Hovering a node: trace upstream & downstream direct links
		for (const l of layout.links) {
			if (l.sourceId === hoveredId || l.targetId === hoveredId) {
				set.add(l.id);
				set.add(l.sourceId);
				set.add(l.targetId);
			}
		}
		return set;
	}, [hoveredId, layout.links]);

	const hoveredNode = layout.nodes.find((n) => n.id === hoveredId) ?? null;
	const hoveredLink = layout.links.find((l) => l.id === hoveredId) ?? null;

	function triggerNodeDrillDown(node: PositionedNode) {
		onSelectDrillDown({
			id: node.id,
			title: node.label,
			subtitle: `${node.sublabel ?? "Cash Flow"} · ${formatPercent(node.percentOfFlow, hideAmounts)} of total flow`,
			totalCents: node.valueCents,
			kind:
				node.kind === "income"
					? "income"
					: node.kind === "deficit"
						? "deficit"
						: node.kind === "savings"
							? "savings"
							: "expense",
			transactions: node.transactions,
		});
	}

	function triggerLinkDrillDown(link: PositionedLink) {
		onSelectDrillDown({
			id: link.id,
			title: link.label,
			subtitle: `${link.transactions.length} matching transactions`,
			totalCents: link.valueCents,
			kind: "flow",
			transactions: link.transactions,
		});
	}

	if (cashFlow.totalFlowCents === 0) {
		return (
			<div className="flex h-64 flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center">
				<Layers className="mb-2 size-7 text-muted-foreground" />
				<p className="text-sm font-medium">
					No matching cash flow in this range
				</p>
				<p className="mt-1 text-xs text-muted-foreground">
					Clear an exclude filter or expand the date window to inspect flows.
				</p>
			</div>
		);
	}

	return (
		<div className="relative w-full">
			{focusedGroupId && onFocusGroup && (
				<div className="mb-2 flex items-center justify-between rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-1.5 text-xs">
					<span className="font-medium text-blue-700 dark:text-blue-300">
						Zoomed into group:{" "}
						<strong>
							{cashFlow.nodes.find((n) => n.groupId === focusedGroupId)
								?.label ?? focusedGroupId}
						</strong>
					</span>
					<button
						type="button"
						onClick={() => onFocusGroup(null)}
						className="rounded px-2 py-0.5 font-semibold text-blue-700 underline-offset-2 hover:underline dark:text-blue-300"
					>
						Reset Zoom
					</button>
				</div>
			)}

			<div className="relative overflow-x-auto">
				<svg
					viewBox={`0 0 ${layout.viewWidth} ${height}`}
					className="h-auto w-full min-w-[660px] select-none"
					role="img"
					aria-label="Interactive Cash Flow Sankey Diagram"
				>
					{/* Column headings */}
					{cashFlow.columnTitles.slice(0, layout.colCount).map((title, col) => (
						<text
							key={title}
							x={
								col === 0
									? layout.colX(col) + layout.nodeWidth
									: col === layout.colCount - 1
										? layout.colX(col)
										: layout.colX(col) + layout.nodeWidth / 2
							}
							y={16}
							textAnchor={
								col === 0
									? "end"
									: col === layout.colCount - 1
										? "start"
										: "middle"
							}
							className="fill-muted-foreground text-[10px] font-semibold uppercase tracking-wider"
						>
							{title}
						</text>
					))}

					{/* Ribbons */}
					<g>
						{layout.links.map((link) => {
							const isActive = !highlightedIds || highlightedIds.has(link.id);
							return (
								// biome-ignore lint/a11y/useSemanticElements: SVG path cannot be a native button
								<path
									key={link.id}
									d={link.path}
									role="button"
									tabIndex={0}
									aria-label={`Inspect flow ${link.label}`}
									fill={link.color}
									fillOpacity={
										hoveredId === link.id ? 0.58 : isActive ? 0.34 : 0.08
									}
									stroke={hoveredId === link.id ? link.color : "none"}
									strokeWidth={hoveredId === link.id ? 1 : 0}
									className="cursor-pointer transition-opacity duration-150 focus:outline-none"
									onMouseEnter={() => setHover(link.id)}
									onMouseLeave={() => setHover(null)}
									onClick={() => triggerLinkDrillDown(link)}
									onKeyDown={(e) => {
										if (e.key === "Enter" || e.key === " ") {
											e.preventDefault();
											triggerLinkDrillDown(link);
										}
									}}
								/>
							);
						})}
					</g>

					{/* Nodes + Labels */}
					<g>
						{layout.nodes.map((node) => {
							const isActive = !highlightedIds || highlightedIds.has(node.id);
							const isLeft = node.column === 0;
							const isLast = node.column === layout.colCount - 1;
							const isMiddle = !isLeft && !isLast;
							const labelX = isLeft
								? node.x - 10
								: isLast
									? node.x + node.width + 10
									: node.x + node.width + 8;
							const anchor = isLeft ? "end" : "start";
							const centerY = node.y + node.height / 2;

							return (
								// biome-ignore lint/a11y/useSemanticElements: SVG group cannot be a native button
								<g
									key={node.id}
									role="button"
									tabIndex={0}
									aria-label={`Inspect ${node.label}`}
									className="cursor-pointer transition-opacity duration-150 focus:outline-none"
									opacity={isActive ? 1 : 0.22}
									onMouseEnter={() => setHover(node.id)}
									onMouseLeave={() => setHover(null)}
									onClick={() => triggerNodeDrillDown(node)}
									onKeyDown={(e) => {
										if (e.key === "Enter" || e.key === " ") {
											e.preventDefault();
											triggerNodeDrillDown(node);
										}
									}}
								>
									<rect
										x={node.x}
										y={node.y}
										width={node.width}
										height={node.height}
										rx={3.5}
										fill={node.color}
										stroke={
											hoveredId === node.id ? "currentColor" : "transparent"
										}
										strokeWidth={1.5}
									/>
									{/* Primary label */}
									<text
										x={labelX}
										y={node.height >= 26 ? centerY - 3 : centerY + 3}
										textAnchor={anchor}
										className={cn(
											"fill-foreground text-[11.5px] font-medium",
											node.kind === "deficit" &&
												"fill-rose-600 font-semibold dark:fill-rose-400",
											node.kind === "savings" &&
												"fill-emerald-700 font-semibold dark:fill-emerald-400",
										)}
									>
										{node.label.length > (isMiddle ? 18 : 24)
											? `${node.label.slice(0, isMiddle ? 17 : 23)}…`
											: node.label}
									</text>
									{/* Amount + % */}
									{node.height >= 22 && (
										<text
											x={labelX}
											y={centerY + 11}
											textAnchor={anchor}
											className="fill-muted-foreground font-mono text-[10.5px]"
										>
											{formatMoney(node.valueCents, hideAmounts)} ·{" "}
											{formatPercent(node.percentOfFlow, hideAmounts)}
										</text>
									)}
								</g>
							);
						})}
					</g>
				</svg>
				{/* Live Hover Inspector Pill */}
				{(hoveredNode || hoveredLink) && (
					<div className="pointer-events-none absolute top-2 right-2 z-20 max-w-xs rounded-lg border border-border bg-popover/95 px-3 py-2 text-xs shadow-lg backdrop-blur-sm">
						{hoveredNode ? (
							<>
								<div className="flex items-center gap-2">
									<span
										className="size-2.5 shrink-0 rounded-full"
										style={{ backgroundColor: hoveredNode.color }}
									/>
									<span className="font-semibold text-foreground">
										{hoveredNode.label}
									</span>
								</div>
								<div className="mt-1 flex items-baseline justify-between gap-4 font-mono">
									<span className="text-sm font-bold text-foreground">
										{formatMoney(hoveredNode.valueCents, hideAmounts)}
									</span>
									<span className="text-[11px] text-muted-foreground">
										{formatPercent(hoveredNode.percentOfFlow, hideAmounts)} of
										flow
									</span>
								</div>
								<p className="mt-1 text-[11px] text-muted-foreground">
									{hoveredNode.transactions.length} transactions · Click to
									drill down
								</p>
							</>
						) : hoveredLink ? (
							<>
								<div className="font-semibold text-foreground">
									{hoveredLink.label}
								</div>
								<div className="mt-1 font-mono text-sm font-bold text-foreground">
									{formatMoney(hoveredLink.valueCents, hideAmounts)}
								</div>
								<p className="mt-0.5 text-[11px] text-muted-foreground">
									{hoveredLink.transactions.length} transactions · Click to
									inspect
								</p>
							</>
						) : null}
					</div>
				)}
			</div>
		</div>
	);
}

/* ============================================================================
 * MOBILE STRATEGY A: Stacked Inflow & Outflow Flow Bars (Variant A)
 * ============================================================================ */
export function MobileStackedFlowBars({
	cashFlow,
	hideAmounts,
	onSelectDrillDown,
}: {
	cashFlow: CashFlowComputation;
	hideAmounts: boolean;
	onSelectDrillDown: (sel: DrillDownSelection) => void;
}) {
	const leftNodes = cashFlow.nodes.filter((n) => n.column === 0);
	const rightNodes = cashFlow.nodes.filter(
		(n) => n.column === 2 && n.kind !== "savings",
	);
	const savingsNode = cashFlow.nodes.find((n) => n.kind === "savings");

	return (
		<div className="space-y-4">
			<div>
				<div className="mb-1.5 flex items-center justify-between text-xs font-semibold">
					<span className="text-muted-foreground uppercase tracking-wider">
						Inflows {cashFlow.isDeficit ? "+ Deficit" : ""}
					</span>
					<span className="font-mono">
						{formatMoney(cashFlow.totalFlowCents, hideAmounts)}
					</span>
				</div>
				<div className="flex h-3.5 w-full overflow-hidden rounded-full bg-muted">
					{leftNodes.map((n) => (
						<div
							key={n.id}
							style={{
								width: `${Math.max(2, n.percentOfFlow)}%`,
								backgroundColor: n.color,
							}}
							title={n.label}
						/>
					))}
				</div>
				<div className="mt-2 space-y-1.5">
					{leftNodes.map((n) => (
						<button
							key={n.id}
							type="button"
							onClick={() =>
								onSelectDrillDown({
									id: n.id,
									title: n.label,
									subtitle: n.sublabel ?? "Inflow",
									totalCents: n.valueCents,
									kind: n.kind === "deficit" ? "deficit" : "income",
									transactions: n.transactions,
								})
							}
							className="flex w-full items-center justify-between rounded-lg border border-border/70 bg-card px-2.5 py-2 text-left text-xs hover:bg-muted/50"
						>
							<span className="flex items-center gap-2 font-medium">
								<span
									className="size-2.5 rounded-full"
									style={{ backgroundColor: n.color }}
								/>
								{n.label}
							</span>
							<span className="flex items-center gap-1.5 font-mono">
								<span>{formatMoney(n.valueCents, hideAmounts)}</span>
								<span className="text-muted-foreground">
									{formatPercent(n.percentOfFlow, hideAmounts)}
								</span>
								<ChevronRight className="size-3.5 text-muted-foreground" />
							</span>
						</button>
					))}
				</div>
			</div>

			<div>
				<div className="mb-1.5 flex items-center justify-between text-xs font-semibold">
					<span className="text-muted-foreground uppercase tracking-wider">
						Outflows & Net Savings
					</span>
					<span className="font-mono">
						{formatMoney(cashFlow.totalFlowCents, hideAmounts)}
					</span>
				</div>
				<div className="flex h-3.5 w-full overflow-hidden rounded-full bg-muted">
					{[...rightNodes, ...(savingsNode ? [savingsNode] : [])].map((n) => (
						<div
							key={n.id}
							style={{
								width: `${Math.max(2, n.percentOfFlow)}%`,
								backgroundColor: n.color,
							}}
							title={n.label}
						/>
					))}
				</div>
				<div className="mt-2 space-y-1.5">
					{[...rightNodes, ...(savingsNode ? [savingsNode] : [])].map((n) => (
						<button
							key={n.id}
							type="button"
							onClick={() =>
								onSelectDrillDown({
									id: n.id,
									title: n.label,
									subtitle: n.sublabel ?? "Outflow",
									totalCents: n.valueCents,
									kind: n.kind === "savings" ? "savings" : "expense",
									transactions: n.transactions,
								})
							}
							className="flex w-full items-center justify-between rounded-lg border border-border/70 bg-card px-2.5 py-2 text-left text-xs hover:bg-muted/50"
						>
							<span className="flex items-center gap-2 font-medium">
								<span
									className="size-2.5 rounded-full"
									style={{ backgroundColor: n.color }}
								/>
								{n.label}
							</span>
							<span className="flex items-center gap-1.5 font-mono">
								<span>{formatMoney(n.valueCents, hideAmounts)}</span>
								<span className="text-muted-foreground">
									{formatPercent(n.percentOfFlow, hideAmounts)}
								</span>
								<ChevronRight className="size-3.5 text-muted-foreground" />
							</span>
						</button>
					))}
				</div>
			</div>
		</div>
	);
}

/* ============================================================================
 * MOBILE STRATEGY B: Step-Through Column Explorer (Variant B)
 * ============================================================================ */
export function MobileColumnStepExplorer({
	cashFlow,
	hideAmounts,
	onSelectDrillDown,
}: {
	cashFlow: CashFlowComputation;
	hideAmounts: boolean;
	onSelectDrillDown: (sel: DrillDownSelection) => void;
}) {
	const [step, setStep] = useState<"in" | "mid" | "leaf">("mid");
	const [selectedMidId, setSelectedMidId] = useState<string | null>(null);

	const hasLeafCol = cashFlow.nodes.some((n) => n.column === 3);
	const inNodes = cashFlow.nodes.filter((n) => n.column === 0);
	const midNodes = cashFlow.nodes.filter((n) => n.column === 2);
	const leafNodes = useMemo(() => {
		const all = cashFlow.nodes.filter((n) => n.column === 3);
		if (!selectedMidId) return all;
		const connected = new Set(
			cashFlow.links
				.filter((l) => l.sourceId === selectedMidId)
				.map((l) => l.targetId),
		);
		return all.filter((n) => connected.has(n.id));
	}, [cashFlow.links, cashFlow.nodes, selectedMidId]);

	const activeList =
		step === "in"
			? inNodes
			: step === "leaf" && hasLeafCol
				? leafNodes
				: midNodes;

	return (
		<div className="space-y-3">
			<div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1 text-xs">
				<button
					type="button"
					onClick={() => setStep("in")}
					className={cn(
						"rounded-md px-2 py-1.5 font-medium transition-colors",
						step === "in"
							? "bg-background text-foreground shadow-xs"
							: "text-muted-foreground",
					)}
				>
					1. Inflows ({inNodes.length})
				</button>
				<button
					type="button"
					onClick={() => {
						setStep("mid");
						setSelectedMidId(null);
					}}
					className={cn(
						"rounded-md px-2 py-1.5 font-medium transition-colors",
						step === "mid"
							? "bg-background text-foreground shadow-xs"
							: "text-muted-foreground",
					)}
				>
					2. {hasLeafCol ? "Groups" : "Outflows"} ({midNodes.length})
				</button>
				<button
					type="button"
					disabled={!hasLeafCol}
					onClick={() => setStep("leaf")}
					className={cn(
						"rounded-md px-2 py-1.5 font-medium transition-colors disabled:opacity-40",
						step === "leaf"
							? "bg-background text-foreground shadow-xs"
							: "text-muted-foreground",
					)}
				>
					3. Detail ({leafNodes.length})
				</button>
			</div>

			{selectedMidId && step === "leaf" && (
				<div className="flex items-center justify-between rounded-md bg-muted/60 px-2.5 py-1 text-[11px]">
					<span>
						Filtered by:{" "}
						<strong>
							{midNodes.find((n) => n.id === selectedMidId)?.label}
						</strong>
					</span>
					<button
						type="button"
						onClick={() => setSelectedMidId(null)}
						className="font-medium text-primary underline"
					>
						Show all
					</button>
				</div>
			)}

			<div className="space-y-2">
				{activeList.map((node) => (
					<div
						key={node.id}
						className="rounded-lg border border-border bg-card p-2.5 text-xs"
					>
						<div className="flex items-center justify-between gap-2">
							<div className="flex items-center gap-2 font-medium">
								<span
									className="size-2.5 rounded-full"
									style={{ backgroundColor: node.color }}
								/>
								<span>{node.label}</span>
							</div>
							<span className="font-mono font-semibold">
								{formatMoney(node.valueCents, hideAmounts)}
							</span>
						</div>
						<div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
							<div
								className="h-full rounded-full"
								style={{
									width: `${Math.min(100, Math.max(3, node.percentOfFlow))}%`,
									backgroundColor: node.color,
								}}
							/>
						</div>
						<div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
							<span>
								{formatPercent(node.percentOfFlow, hideAmounts)} of flow
							</span>
							<div className="flex items-center gap-2">
								{step === "mid" && hasLeafCol && node.kind !== "savings" && (
									<button
										type="button"
										onClick={() => {
											setSelectedMidId(node.id);
											setStep("leaf");
										}}
										className="inline-flex items-center gap-0.5 font-medium text-primary"
									>
										Trace children <ArrowRight className="size-3" />
									</button>
								)}
								<button
									type="button"
									onClick={() =>
										onSelectDrillDown({
											id: node.id,
											title: node.label,
											subtitle: node.sublabel ?? "Cash Flow",
											totalCents: node.valueCents,
											kind:
												node.kind === "income"
													? "income"
													: node.kind === "deficit"
														? "deficit"
														: node.kind === "savings"
															? "savings"
															: "expense",
											transactions: node.transactions,
										})
									}
									className="font-medium text-foreground underline-offset-2 hover:underline"
								>
									Transactions ({node.transactions.length})
								</button>
							</div>
						</div>
					</div>
				))}
			</div>
		</div>
	);
}

/* ============================================================================
 * MOBILE STRATEGY C: Vertical Top-to-Bottom Proportional Flow Funnel (Variant C)
 * ============================================================================ */
export function MobileVerticalFlowFunnel({
	cashFlow,
	hideAmounts,
	onSelectDrillDown,
}: {
	cashFlow: CashFlowComputation;
	hideAmounts: boolean;
	onSelectDrillDown: (sel: DrillDownSelection) => void;
}) {
	const inNodes = cashFlow.nodes.filter((n) => n.column === 0);
	const outNodes = cashFlow.nodes.filter(
		(n) => n.column === 2 && n.kind !== "savings",
	);
	const savingsNode = cashFlow.nodes.find((n) => n.kind === "savings");

	return (
		<div className="space-y-2.5">
			{/* Top: Income Sources */}
			<div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
				<div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
					<span>Inflows {cashFlow.isDeficit ? "& Deficit Bridge" : ""}</span>
					<span className="font-mono">
						{formatMoney(cashFlow.totalFlowCents, hideAmounts)}
					</span>
				</div>
				<div className="grid grid-cols-2 gap-1.5">
					{inNodes.map((n) => (
						<button
							key={n.id}
							type="button"
							onClick={() =>
								onSelectDrillDown({
									id: n.id,
									title: n.label,
									subtitle: n.sublabel ?? "Inflow",
									totalCents: n.valueCents,
									kind: n.kind === "deficit" ? "deficit" : "income",
									transactions: n.transactions,
								})
							}
							className={cn(
								"rounded-lg border p-2 text-left text-xs transition-colors hover:bg-background",
								n.kind === "deficit"
									? "border-rose-500/40 bg-rose-500/10"
									: "border-border/70 bg-background/80",
							)}
						>
							<div className="truncate font-medium">{n.label}</div>
							<div className="mt-0.5 font-mono text-[11px] font-semibold">
								{formatMoney(n.valueCents, hideAmounts)}
							</div>
						</button>
					))}
				</div>
			</div>

			{/* Funnel Connector */}
			<div className="flex items-center justify-center gap-2 text-[11px] font-medium text-muted-foreground">
				<ArrowDown className="size-3.5" />
				<span>
					Pool Conservation: {formatMoney(cashFlow.totalFlowCents, hideAmounts)}
				</span>
				<ArrowDown className="size-3.5" />
			</div>

			{/* Middle: Proportional Expense Waterfall */}
			<div className="space-y-1.5 rounded-xl border border-border bg-card p-3">
				<div className="mb-1 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
					<span>Spending Allocation</span>
					<span className="font-mono">
						{formatMoney(cashFlow.totalExpenseCents, hideAmounts)}
					</span>
				</div>
				{outNodes.map((n) => (
					<button
						key={n.id}
						type="button"
						onClick={() =>
							onSelectDrillDown({
								id: n.id,
								title: n.label,
								subtitle: n.sublabel ?? "Outflow",
								totalCents: n.valueCents,
								kind: "expense",
								transactions: n.transactions,
							})
						}
						className="group relative block w-full overflow-hidden rounded-lg border border-border/60 p-2 text-left text-xs"
					>
						<div
							className="absolute inset-y-0 left-0 opacity-15 transition-opacity group-hover:opacity-25"
							style={{
								width: `${Math.min(100, Math.max(4, n.percentOfFlow))}%`,
								backgroundColor: n.color,
							}}
						/>
						<div className="relative flex items-center justify-between gap-2">
							<span className="flex items-center gap-2 font-medium">
								<span
									className="size-2 rounded-full"
									style={{ backgroundColor: n.color }}
								/>
								{n.label}
							</span>
							<span className="font-mono font-semibold">
								{formatMoney(n.valueCents, hideAmounts)}{" "}
								<span className="text-[10px] font-normal text-muted-foreground">
									({formatPercent(n.percentOfFlow, hideAmounts)})
								</span>
							</span>
						</div>
					</button>
				))}
			</div>

			{/* Bottom: Net Savings */}
			{savingsNode && (
				<button
					type="button"
					onClick={() =>
						onSelectDrillDown({
							id: savingsNode.id,
							title: savingsNode.label,
							subtitle: savingsNode.sublabel ?? "Net Savings",
							totalCents: savingsNode.valueCents,
							kind: "savings",
							transactions: savingsNode.transactions,
						})
					}
					className="flex w-full items-center justify-between rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-left text-xs"
				>
					<span className="flex items-center gap-2 font-semibold text-emerald-700 dark:text-emerald-400">
						<Sparkles className="size-4" />
						Net Savings ({formatPercent(cashFlow.savingsRatePct, hideAmounts)})
					</span>
					<span className="font-mono text-sm font-bold text-emerald-700 dark:text-emerald-400">
						{formatMoney(savingsNode.valueCents, hideAmounts)}
					</span>
				</button>
			)}
		</div>
	);
}

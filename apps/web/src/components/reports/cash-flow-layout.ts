import type { CashFlowLink, CashFlowNode } from "@/lib/contracts/cash-flow";

export const SANKEY_WIDTH = 720;
export const SANKEY_NODE_WIDTH = 14;
/** Room beside the outer columns for their labels. */
export const SANKEY_LABEL_WIDTH = 190;
/** Room above the columns for their headings and the pool's label. */
const TOP = 48;
const BOTTOM = 12;
/** The height of everything that flowed; each band is its share of this. */
const FLOW_HEIGHT = 320;
/** The same while the drill-down drawer takes the bottom of the page. */
const COMPACT_FLOW_HEIGHT = 140;
const GAP = 10;
/** Fits a node's two lines of text, so small neighbors' labels stay apart. */
export const SANKEY_LABEL_HEIGHT = 32;
/** Keeps a tiny node visible. */
const MIN_NODE_HEIGHT = 2;

/** What stands in a column: a node, or a ribbon on its way past it. */
interface Slot {
	key: string;
	height: number;
	/** Room above it for a label. */
	above: number;
	/** All the height it takes, with its label. */
	slot: number;
}

export interface PlacedNode extends CashFlowNode {
	x: number;
	y: number;
	height: number;
}

export interface PlacedLink extends CashFlowLink {
	/** The outline of a band that meets both of its nodes. */
	path: string;
}

/**
 * Places the bands in an SVG `SANKEY_WIDTH` wide. One scale covers every column,
 * so heights compare across them, and the drawing grows taller rather than
 * squeezing the bands of a long column. A link that skips columns gets a lane
 * below their nodes, so it never runs behind one.
 */
export function layOutCashFlow(
	nodes: CashFlowNode[],
	links: CashFlowLink[],
	{ compact = false }: { compact?: boolean } = {},
): { nodes: PlacedNode[]; links: PlacedLink[]; height: number } {
	const flowHeight = compact ? COMPACT_FLOW_HEIGHT : FLOW_HEIGHT;
	const lastColumn = Math.max(...nodes.map(({ column }) => column));
	const nodeById = new Map(nodes.map((node) => [node.id, node]));
	const heightOf = ({ percentOfFlow }: CashFlowNode) =>
		Math.max(MIN_NODE_HEIGHT, (percentOfFlow / 100) * flowHeight);
	/** The links that pass `column` by, without a node in it. */
	const passing = (column: number) =>
		links.flatMap((link) => {
			const source = nodeById.get(link.sourceId);
			const target = nodeById.get(link.targetId);
			return source &&
				target &&
				source.column < column &&
				column < target.column
				? { link, height: (link.amount / source.amount) * heightOf(source) }
				: [];
		});
	const xOf = (column: number) =>
		SANKEY_LABEL_WIDTH +
		((SANKEY_WIDTH - 2 * SANKEY_LABEL_WIDTH - SANKEY_NODE_WIDTH) * column) /
			lastColumn;
	const columns = Array.from({ length: lastColumn + 1 }, (_, column) => {
		const inColumn = nodes.filter((node) => node.column === column);
		const isOuter = column === 0 || column === lastColumn;
		// A lone inner node's label fits in the room above the columns.
		const above = isOuter || inColumn.length === 1 ? 0 : SANKEY_LABEL_HEIGHT;
		const slots: Slot[] = [
			...inColumn.map((node) => {
				const height = heightOf(node);
				return {
					key: node.id,
					height,
					above,
					slot: above + Math.max(height, isOuter ? SANKEY_LABEL_HEIGHT : 0),
				};
			}),
			...passing(column).map(({ link, height }) => ({
				key: laneKey(link, column),
				height,
				above: 0,
				slot: height,
			})),
		];
		const height =
			slots.reduce((sum, { slot }) => sum + slot, 0) + GAP * (slots.length - 1);
		return { slots, height };
	});
	const tallest = Math.max(...columns.map(({ height }) => height));

	const tops = new Map<string, number>();
	for (const { slots, height: columnHeight } of columns) {
		let top = TOP + (tallest - columnHeight) / 2;
		for (const { key, height, above, slot } of slots) {
			tops.set(key, top + above + (slot - above - height) / 2);
			top += slot + GAP;
		}
	}
	const placed = new Map(
		nodes.map((node): [string, PlacedNode] => [
			node.id,
			{
				...node,
				x: xOf(node.column),
				y: tops.get(node.id) ?? TOP,
				height: heightOf(node),
			},
		]),
	);

	/** Where the next link meets each side of a node. */
	const used = new Map<string, number>();
	const takeEnd = (node: PlacedNode, side: "in" | "out", amount: number) => {
		const key = `${side}:${node.id}`;
		const top = used.get(key) ?? node.y;
		const bottom = top + (amount / node.amount) * node.height;
		used.set(key, bottom);
		return { top, bottom };
	};
	return {
		nodes: [...placed.values()],
		links: links.flatMap((link) => {
			const source = placed.get(link.sourceId);
			const target = placed.get(link.targetId);
			if (!source || !target) return [];
			const from = takeEnd(source, "out", link.amount);
			const to = takeEnd(target, "in", link.amount);
			const lanes = Array.from(
				{ length: Math.max(0, target.column - source.column - 1) },
				(_, index) => {
					const column = source.column + 1 + index;
					const top = tops.get(laneKey(link, column)) ?? from.top;
					const x = xOf(column);
					const bottom = top + from.bottom - from.top;
					return [
						{ x, top, bottom },
						{ x: x + SANKEY_NODE_WIDTH, top, bottom },
					];
				},
			).flat();
			return {
				...link,
				path: ribbon([
					{ x: source.x + SANKEY_NODE_WIDTH, ...from },
					...lanes,
					{ x: target.x, ...to },
				]),
			};
		}),
		height: TOP + tallest + BOTTOM,
	};
}

/** The slot a link takes in a column it only passes. */
function laneKey({ id }: CashFlowLink, column: number): string {
	return `lane:${column}:${id}`;
}

/** The outline of a band through `stops`: along their tops, and back below. */
function ribbon(stops: { x: number; top: number; bottom: number }[]): string {
	const edge = (points: { x: number; y: number }[]) =>
		points.slice(1).map(({ x, y }, index) => {
			const from = points[index];
			const middle = (from.x + x) / 2;
			return `C ${middle} ${from.y}, ${middle} ${y}, ${x} ${y}`;
		});
	const tops = stops.map(({ x, top }) => ({ x, y: top }));
	const bottoms = stops.map(({ x, bottom }) => ({ x, y: bottom })).reverse();
	return [
		`M ${tops[0].x} ${tops[0].y}`,
		...edge(tops),
		`L ${bottoms[0].x} ${bottoms[0].y}`,
		...edge(bottoms),
		"Z",
	].join(" ");
}

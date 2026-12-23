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
const GAP = 10;
/** Fits a node's two lines of text, so small neighbors' labels stay apart. */
export const SANKEY_LABEL_HEIGHT = 32;
/** Keeps a tiny node visible. */
const MIN_NODE_HEIGHT = 2;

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
 * squeezing the bands of a long column.
 */
export function layOutCashFlow(
	nodes: CashFlowNode[],
	links: CashFlowLink[],
): { nodes: PlacedNode[]; links: PlacedLink[]; height: number } {
	const lastColumn = Math.max(...nodes.map(({ column }) => column));
	const xOf = (column: number) =>
		SANKEY_LABEL_WIDTH +
		((SANKEY_WIDTH - 2 * SANKEY_LABEL_WIDTH - SANKEY_NODE_WIDTH) * column) /
			lastColumn;
	const columns = Array.from({ length: lastColumn + 1 }, (_, column) => {
		const slots = nodes
			.filter((node) => node.column === column)
			.map((node) => {
				const height = Math.max(
					MIN_NODE_HEIGHT,
					(node.percentOfFlow / 100) * FLOW_HEIGHT,
				);
				return { node, height, slot: Math.max(height, SANKEY_LABEL_HEIGHT) };
			});
		const height =
			slots.reduce((sum, { slot }) => sum + slot, 0) + GAP * (slots.length - 1);
		return { slots, height };
	});
	const tallest = Math.max(...columns.map(({ height }) => height));

	const placed = new Map<string, PlacedNode>();
	for (const [column, { slots, height: columnHeight }] of columns.entries()) {
		let top = TOP + (tallest - columnHeight) / 2;
		for (const { node, height, slot } of slots) {
			placed.set(node.id, {
				...node,
				x: xOf(column),
				y: top + (slot - height) / 2,
				height,
			});
			top += slot + GAP;
		}
	}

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
			const start = source.x + SANKEY_NODE_WIDTH;
			const end = target.x;
			const middle = (start + end) / 2;
			return {
				...link,
				path: [
					`M ${start} ${from.top}`,
					`C ${middle} ${from.top}, ${middle} ${to.top}, ${end} ${to.top}`,
					`L ${end} ${to.bottom}`,
					`C ${middle} ${to.bottom}, ${middle} ${from.bottom}, ${start} ${from.bottom}`,
					"Z",
				].join(" "),
			};
		}),
		height: TOP + tallest + BOTTOM,
	};
}

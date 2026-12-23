import type { ReportFigureSource } from "@/components/reports/report-figure";
import type {
	CashFlowLink,
	CashFlowNode,
	CashFlowPositiveInflow,
	CashFlowReport,
} from "@/lib/contracts/cash-flow";

/**
 * What every Cash Flow figure keeps in view above its transactions. A phone's
 * funnel has no element by this name, so the figure itself stays in view there.
 */
export const CASH_FLOW_DIAGRAM_ID = "cash-flow-diagram";

/** A node or ribbon of the diagram, or of the funnel that stands in for it. */
export function bandFigure({
	id,
	label,
	drillDown,
}: CashFlowNode | CashFlowLink): ReportFigureSource {
	return {
		id: `cash-flow-band-${id}`,
		title: label,
		target: drillDown,
		chartId: CASH_FLOW_DIAGRAM_ID,
	};
}

/** A row of the Flow Breakdown. */
export function rowFigure(node: CashFlowNode): ReportFigureSource {
	return { ...bandFigure(node), id: `cash-flow-row-${node.id}` };
}

/** A Positive Inflow Category's pill. */
export function inflowFigure({
	categoryId,
	categoryName,
	drillDown,
}: CashFlowPositiveInflow): ReportFigureSource {
	return {
		id: `cash-flow-inflow-${categoryId}`,
		title: categoryName,
		target: drillDown,
		chartId: CASH_FLOW_DIAGRAM_ID,
	};
}

/**
 * The figure called `id` as `report` has it now, if it still does. Its target can
 * depend on the report's data: Other Income leaves out the largest Payees, and
 * the Cash Pool the Categories that are in no band.
 */
export function findCashFlowFigure(
	{ nodes, links, groups, positiveInflowCategories }: CashFlowReport,
	id: string,
): ReportFigureSource | undefined {
	// Isolating a group draws its Categories whatever the grouping.
	const allNodes = [
		...nodes,
		...groups.flatMap(({ group, categories }) => [group, ...categories]),
	];
	const allLinks = [...links, ...groups.flatMap((group) => group.links)];
	return [
		...allNodes.flatMap((node) => [bandFigure(node), rowFigure(node)]),
		...allLinks.map(bandFigure),
		...positiveInflowCategories.map(inflowFigure),
	].find((figure) => figure.id === id);
}

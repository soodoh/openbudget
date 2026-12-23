import { useId } from "react";
import { useReportFigureButton } from "@/components/reports/report-figure";
import type { CashFlowNode, CashFlowReport } from "@/lib/contracts/cash-flow";
import { formatReportPercent } from "@/lib/contracts/report-presentation";
import { cn } from "@/lib/utils";

/** What a row says under its name when the node has nothing of its own. */
const KIND_SUBLABELS: Partial<Record<CashFlowNode["kind"], string>> = {
	bucket: "Flex Bucket",
	deficit: "Balancing inflow",
	group: "Category Group",
	savings: "Income not spent",
};

/**
 * What the Flow Breakdown lists: where the Cash Pool's money goes, and the
 * Deficit that tops it up.
 */
export function cashFlowBreakdownNodes({
	nodes,
	links,
}: Pick<CashFlowReport, "nodes" | "links">): CashFlowNode[] {
	const poolId = nodes.find(({ kind }) => kind === "pool")?.id;
	const fed = new Set(
		links
			.filter(({ sourceId }) => sourceId === poolId)
			.map(({ targetId }) => targetId),
	);
	return nodes.filter(({ id, kind }) => kind === "deficit" || fed.has(id));
}

/**
 * The rows that stand for what the diagram points at: a row's own node, the row
 * at either end of a ribbon, or the rows that feed a node without one. The Cash
 * Pool is everyone's, so it is no row's.
 */
export function highlightedRowIds(
	rows: CashFlowNode[],
	{ nodes, links }: Pick<CashFlowReport, "nodes" | "links">,
	activeId: string | null,
): Set<string> {
	const rowIds = new Set(rows.map(({ id }) => id));
	const rowsAmong = (ids: string[]) =>
		new Set(ids.filter((id) => rowIds.has(id)));
	if (activeId === null) return new Set();
	if (rowIds.has(activeId)) return new Set([activeId]);
	const link = links.find(({ id }) => id === activeId);
	if (link) return rowsAmong([link.sourceId, link.targetId]);
	const node = nodes.find(({ id }) => id === activeId);
	if (!node || node.kind === "pool") return new Set();
	return rowsAmong(
		links
			.filter(({ targetId }) => targetId === activeId)
			.map(({ sourceId }) => sourceId),
	);
}

/** The diagram's figures as a table; each row opens its transactions. */
export function CashFlowBreakdown({
	rows,
	highlighted,
	onActiveChange,
	money,
}: {
	rows: CashFlowNode[];
	highlighted: Set<string>;
	onActiveChange: (id: string | null) => void;
	money: (amount: number) => string;
}) {
	const headingId = useId();
	const figureButton = useReportFigureButton();
	return (
		<div className="overflow-x-auto rounded-xl border bg-card">
			<h2 id={headingId} className="px-4 py-3 font-semibold">
				Flow Breakdown
			</h2>
			<table
				aria-labelledby={headingId}
				className="w-full text-sm tabular-nums"
			>
				<thead className="bg-muted/60 text-muted-foreground">
					<tr className="whitespace-nowrap [&>th]:px-2 [&>th]:py-2 [&>th]:font-medium sm:[&>th]:px-4">
						<th scope="col" className="text-left">
							Flow Node
						</th>
						<th scope="col" className="text-right">
							Amount
						</th>
						<th scope="col" className="text-right">
							% of Pool
						</th>
						<th scope="col" className="text-right">
							<abbr title="Transactions" className="no-underline">
								Txns
							</abbr>
						</th>
					</tr>
				</thead>
				<tbody>
					{rows.map((node) => {
						const {
							description,
							props: { onClick, className, ...button },
						} = figureButton({
							id: `cash-flow-row-${node.id}`,
							title: node.label,
							target: node.drillDown,
						});
						const sublabel = node.sublabel ?? KIND_SUBLABELS[node.kind];
						return (
							// The button in it is the keyboard's way to the same click.
							<tr
								key={node.id}
								data-highlighted={highlighted.has(node.id) || undefined}
								onClick={onClick}
								onPointerEnter={() => onActiveChange(node.id)}
								onPointerLeave={() => onActiveChange(null)}
								onFocus={() => onActiveChange(node.id)}
								onBlur={() => onActiveChange(null)}
								className="cursor-pointer border-t data-highlighted:bg-accent [&>*]:px-2 [&>*]:py-2 sm:[&>*]:px-4"
							>
								<th scope="row" className="text-left font-medium">
									<span className="flex items-baseline gap-2">
										<span
											aria-hidden="true"
											className="size-2.5 shrink-0 rounded-full"
											style={{ backgroundColor: node.color }}
										/>
										<span className="min-w-0 wrap-anywhere">
											<button
												type="button"
												title={description}
												{...button}
												className={cn(
													"cursor-pointer rounded-sm text-left outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
													className,
												)}
											>
												{node.label}
											</button>
											{sublabel && (
												<span className="block text-xs font-normal text-muted-foreground">
													{sublabel}
												</span>
											)}
										</span>
									</span>
								</th>
								<td className="text-right whitespace-nowrap">
									{money(node.amount)}
								</td>
								<td className="text-right whitespace-nowrap">
									{formatReportPercent(node.percentOfFlow / 100)}
								</td>
								<td className="text-right">{node.transactionCount}</td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</div>
	);
}

import { expect } from "vitest";
import type {
	CashFlowLink,
	CashFlowNode,
	CashFlowReport,
} from "@/lib/contracts/cash-flow";

/** The kinds that stand for spending, whose IDs start with the kind. */
const SPENDING_KINDS: CashFlowNode["kind"][] = ["group", "category", "bucket"];

const isSpending = ({ kind }: CashFlowNode) => SPENDING_KINDS.includes(kind);

const sum = (bands: { amount: number }[]) =>
	bands.reduce((total, { amount }) => total + amount, 0);

/**
 * The rules a Cash Flow report follows that its types can't express: it
 * balances, its bands carry exactly what flowed, and its IDs, columns, links and
 * drill-downs are as the service sends them. Service and UI stub tests share it,
 * so it must not import the database.
 */
export function expectCashFlowShape(report: CashFlowReport) {
	expectConserved(report);
	for (const node of report.nodes.filter(isSpending)) expectSpendingNode(node);
	expectLinks(report.links, report.nodes);

	const pool = report.nodes.find(({ kind }) => kind === "pool") as CashFlowNode;
	for (const { group, categories, links } of report.groups) {
		expect([group.kind, group.column], group.label).toEqual(["group", 2]);
		for (const category of categories) {
			expect([category.kind, category.column], category.label).toEqual([
				"category",
				3,
			]);
		}
		for (const node of [group, ...categories]) expectSpendingNode(node);
		expect(
			links.map(({ sourceId, targetId }) => [sourceId, targetId]),
			group.label,
		).toEqual([
			[pool.id, group.id],
			...categories.map(({ id }) => [group.id, id]),
		]);
		expectLinks(links, [pool, group, ...categories]);
	}
}

/** Checks the accounting equation, and that the bands carry exactly it. */
function expectConserved(report: CashFlowReport) {
	const { totalIncome, totalExpenses, deficit, surplus, totalFlow } = report;
	expect(totalIncome + deficit).toBe(totalFlow);
	expect(totalExpenses + surplus).toBe(totalFlow);
	expect(Math.min(deficit, surplus)).toBe(0);
	for (const band of [...report.nodes, ...report.links]) {
		expect(band.amount, band.label).toBeGreaterThan(0);
		expect(Number.isInteger(band.amount)).toBe(true);
	}
	expect(JSON.stringify(report)).not.toMatch(/NaN|Infinity/);

	const pool = report.nodes.find(({ kind }) => kind === "pool");
	for (const node of report.nodes) {
		const inflow = report.links.filter(({ targetId }) => targetId === node.id);
		const outflow = report.links.filter(({ sourceId }) => sourceId === node.id);
		if (node.column > 0) expect(sum(inflow), node.label).toBe(node.amount);
		// A band that feeds others hands on all of it.
		if (node.column < 2 || node.kind === "bucket" || outflow.length > 0) {
			expect(sum(outflow), node.label).toBe(node.amount);
		}
	}
	expect(sum(pool ? [pool] : [])).toBe(totalFlow);
}

/** Uncategorized spending is a `category` node with an ID of its own. */
function expectSpendingNode({ id, kind, label, drillDown }: CashFlowNode) {
	if (!(kind === "category" && id === "expense:uncategorized")) {
		expect(id, label).toMatch(new RegExp(`^${kind}:.`));
	}
	expect(drillDown, label).not.toEqual({});
}

/**
 * Each link joins two of `nodes` and is named for them. One that carries
 * spending says which lines are behind it.
 */
function expectLinks(links: CashFlowLink[], nodes: CashFlowNode[]) {
	const byId = new Map(nodes.map((node) => [node.id, node]));
	for (const { id, sourceId, targetId, label, drillDown } of links) {
		expect(id, label).toBe(`${sourceId}->${targetId}`);
		const ends = [sourceId, targetId].map((end) => byId.get(end));
		for (const end of ends) expect(end, id).toBeDefined();
		if (ends.some((end) => end && isSpending(end))) {
			expect(drillDown, label).not.toEqual({});
		}
	}
}

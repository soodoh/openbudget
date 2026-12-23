import { ArrowDown } from "lucide-react";
import { useId } from "react";
import { bandFigure } from "@/components/reports/cash-flow-figures";
import { useReportFigureButton } from "@/components/reports/report-figure";
import type {
	CashFlowLink,
	CashFlowNode,
	CashFlowReport,
} from "@/lib/contracts/cash-flow";
import {
	cashFlowBreakdownNodes,
	formatReportPercent,
} from "@/lib/contracts/report-presentation";
import { cn } from "@/lib/utils";

/**
 * The Cash Flow diagram as a phone draws it, top to bottom: the inflows, the
 * pool they fill, what it was spent on as bars of their share of it, and any Net
 * Savings. Each figure opens its transactions.
 */
export function CashFlowFunnel({
	report,
	money,
}: {
	report: CashFlowReport;
	money: (amount: number) => string;
}) {
	const { nodes, links, totalFlow, totalExpenses, deficit, savingsRate } =
		report;
	const inflows = nodes.filter(({ column }) => column === 0);
	// What the pool feeds directly, so that no spending shows twice.
	const uses = cashFlowBreakdownNodes(report).filter(
		({ kind }) => kind !== "deficit" && kind !== "savings",
	);
	const savings = nodes.find(({ kind }) => kind === "savings");
	const nodeById = new Map(nodes.map((node) => [node.id, node]));
	/** What a Category Group or Flex Bucket sends on, as a bar each. */
	const parts = (use: CashFlowNode) =>
		links
			.filter(({ sourceId }) => sourceId === use.id)
			.map((link) => ({
				link,
				label: nodeById.get(link.targetId)?.label ?? link.label,
			}));

	return (
		<div className="space-y-3">
			<FunnelSection
				title={deficit > 0 ? "Inflows & Deficit Bridge" : "Inflows"}
				total={money(totalFlow)}
			>
				<ul className="grid grid-cols-2 gap-2">
					{inflows.map((node) => (
						<li key={node.id} className="min-w-0">
							<InflowCard node={node} money={money} />
						</li>
					))}
				</ul>
			</FunnelSection>
			<section
				aria-label="Pool Conservation"
				className="flex flex-col items-center text-center text-sm"
			>
				<ArrowDown
					aria-hidden="true"
					className="size-4 text-muted-foreground"
				/>
				<p className="font-medium text-muted-foreground">Pool Conservation</p>
				<p className="font-semibold tabular-nums wrap-anywhere">
					{money(totalFlow)}
				</p>
				<ArrowDown
					aria-hidden="true"
					className="size-4 text-muted-foreground"
				/>
			</section>
			<FunnelSection title="Spending Allocation" total={money(totalExpenses)}>
				<ul className="space-y-2">
					{uses.map((use) => {
						const within = parts(use);
						return (
							<li key={use.id} className="space-y-2">
								<SpendingBar
									band={use}
									label={use.label}
									share={use.amount / totalFlow}
									money={money}
								/>
								{within.length > 0 && (
									<ul
										aria-label={`Within ${use.label}`}
										className="ml-4 space-y-2"
									>
										{within.map(({ link, label }) => (
											<li key={link.id}>
												<SpendingBar
													band={link}
													label={label}
													share={link.amount / totalFlow}
													money={money}
												/>
											</li>
										))}
									</ul>
								)}
							</li>
						);
					})}
				</ul>
			</FunnelSection>
			{savings && (
				<SavingsCard node={savings} rate={savingsRate} money={money} />
			)}
		</div>
	);
}

function FunnelSection({
	title,
	total,
	children,
}: {
	title: string;
	total: string;
	children: React.ReactNode;
}) {
	const headingId = useId();
	return (
		<section
			aria-labelledby={headingId}
			className="space-y-2 rounded-xl border bg-card p-3"
		>
			<div className="flex flex-wrap items-baseline justify-between gap-x-3">
				<h2 id={headingId} className="font-semibold">
					{title}
				</h2>
				<p className="ml-auto font-semibold tabular-nums wrap-anywhere">
					{total}
				</p>
			</div>
			{children}
		</section>
	);
}

/** A button that opens a node's or a ribbon's transactions. */
function FunnelButton({
	band,
	className,
	children,
}: {
	band: CashFlowNode | CashFlowLink;
	className: string;
	children: React.ReactNode;
}) {
	const figureButton = useReportFigureButton();
	const {
		description,
		props: { className: scrollClass, ...props },
	} = figureButton(bandFigure(band));
	return (
		<button
			type="button"
			title={description}
			{...props}
			className={cn(
				"w-full cursor-pointer rounded-lg border text-left text-sm outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring aria-[current=true]:border-foreground",
				scrollClass,
				className,
			)}
		>
			{children}
		</button>
	);
}

function InflowCard({
	node,
	money,
}: {
	node: CashFlowNode;
	money: (amount: number) => string;
}) {
	return (
		<FunnelButton
			band={node}
			className={cn(
				"flex h-full flex-col justify-between gap-1 p-2",
				node.kind === "deficit"
					? "border-destructive/50 bg-destructive/10"
					: "bg-background hover:bg-muted",
			)}
		>
			<span className="wrap-anywhere">{node.label}</span>
			<span className="font-semibold tabular-nums wrap-anywhere">
				{money(node.amount)}
			</span>
		</FunnelButton>
	);
}

/** A full-width row, filled as far as its share of the pool. */
function SpendingBar({
	band,
	label,
	share,
	money,
}: {
	band: CashFlowNode | CashFlowLink;
	label: string;
	/** Of the pool, from 0 to 1. */
	share: number;
	money: (amount: number) => string;
}) {
	return (
		<FunnelButton band={band} className="relative block overflow-hidden">
			<span
				aria-hidden="true"
				data-testid="cash-flow-bar-fill"
				className="absolute inset-y-0 left-0 opacity-20"
				style={{ width: `${share * 100}%`, backgroundColor: band.color }}
			/>
			<span className="relative flex flex-wrap items-baseline justify-between gap-x-3 p-2">
				<span className="flex min-w-0 items-baseline gap-2">
					<span
						aria-hidden="true"
						className="size-2.5 shrink-0 rounded-full"
						style={{ backgroundColor: band.color }}
					/>
					<span className="min-w-0 font-medium wrap-anywhere">{label}</span>
				</span>
				<span className="ml-auto flex min-w-0 flex-wrap justify-end gap-x-2 tabular-nums">
					<span className="font-semibold wrap-anywhere">
						{money(band.amount)}
					</span>
					<span className="text-muted-foreground">
						{formatReportPercent(share)} of Pool
					</span>
				</span>
			</span>
		</FunnelButton>
	);
}

function SavingsCard({
	node,
	rate,
	money,
}: {
	node: CashFlowNode;
	rate: number | null;
	money: (amount: number) => string;
}) {
	return (
		<FunnelButton
			band={node}
			className="flex flex-wrap items-center justify-between gap-x-3 rounded-xl border-emerald-600/40 bg-emerald-500/10 p-3 hover:bg-emerald-500/20"
		>
			<span className="flex min-w-0 flex-col">
				<span className="font-semibold">{node.label}</span>
				<span className="text-muted-foreground tabular-nums">
					Savings Rate {rate === null ? "—" : formatReportPercent(rate)}
				</span>
			</span>
			<span className="ml-auto text-base font-semibold text-emerald-700 tabular-nums wrap-anywhere dark:text-emerald-300">
				{money(node.amount)}
			</span>
		</FunnelButton>
	);
}

import { Button } from "@/components/ui/button";
import type {
	CashFlowGroupBreakdown,
	CashFlowReport,
} from "@/lib/contracts/cash-flow";
import { cn } from "@/lib/utils";

/** The Category Groups the diagram can be narrowed to: those it shows. */
export function isolatableGroups({
	nodes,
	groups,
}: Pick<CashFlowReport, "nodes" | "groups">): CashFlowGroupBreakdown[] {
	return nodes.some(({ kind }) => kind === "group") ? groups : [];
}

/**
 * The inflows, the Cash Pool, and one Category Group with its Categories. Every
 * amount and share stays that of the whole flow.
 */
export function isolateGroup(
	{ nodes, links, totalFlow }: CashFlowReport,
	{ group, categories, links: groupLinks }: CashFlowGroupBreakdown,
): Pick<CashFlowReport, "nodes" | "links" | "totalFlow"> {
	const inflows = nodes.filter(
		({ column, kind }) => column === 0 || kind === "pool",
	);
	const inflowIds = new Set(inflows.map(({ id }) => id));
	return {
		totalFlow,
		nodes: [...inflows, group, ...categories],
		links: [
			...links.filter(({ targetId }) => inflowIds.has(targetId)),
			...groupLinks,
		],
	};
}

/** A pill per Category Group; pressing the isolated one shows everything again. */
export function IsolateGroupPills({
	groups,
	isolatedId,
	onIsolate,
}: {
	groups: CashFlowGroupBreakdown[];
	isolatedId: string | null;
	onIsolate: (groupId: string | null) => void;
}) {
	return (
		// biome-ignore lint/a11y/useSemanticElements: a fieldset can't be a flex row.
		<div
			role="group"
			aria-label="Isolate Group"
			className="flex flex-wrap items-center gap-1.5 text-xs"
		>
			<span className="font-medium text-muted-foreground">Isolate Group:</span>
			{groups.map(({ group: { id, groupId = id, label, color } }) => {
				const pressed = groupId === isolatedId;
				return (
					<button
						key={id}
						id={pillId(groupId)}
						type="button"
						aria-pressed={pressed}
						onClick={() => onIsolate(pressed ? null : groupId)}
						className={cn(
							"flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-left outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring",
							pressed ? "border-primary bg-primary/10" : "hover:bg-muted",
						)}
					>
						<span
							aria-hidden="true"
							className="size-2 shrink-0 rounded-full"
							style={{ backgroundColor: color }}
						/>
						<span className="min-w-0 wrap-anywhere">{label}</span>
					</button>
				);
			})}
		</div>
	);
}

const pillId = (groupId: string) => `cash-flow-isolate-${groupId}`;

/** Says which group the diagram is narrowed to, with the way back. */
export function ZoomBreadcrumb({
	group: { id, groupId = id, label },
	onReset,
}: {
	group: CashFlowGroupBreakdown["group"];
	onReset: () => void;
}) {
	return (
		<div
			data-testid="cash-flow-zoom"
			className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-1.5"
		>
			<p className="min-w-0 wrap-anywhere">
				Zoomed into group: <strong>{label}</strong>
			</p>
			<Button
				type="button"
				variant="outline"
				size="sm"
				onClick={() => {
					// This button leaves with the breadcrumb.
					document.getElementById(pillId(groupId))?.focus();
					onReset();
				}}
			>
				Reset Zoom
			</Button>
		</div>
	);
}

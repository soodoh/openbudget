import { ArrowRight, Lock, ShieldAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import {
	REVIEW_STATUS_LABELS,
	RULE_TRACE_STATUS_LABELS,
	TRANSACTION_HIDDEN_BADGE_LABELS,
	UNCATEGORIZED_TRANSACTION_LABELS,
} from "@/lib/contracts/common";
import type {
	RulePreviewSnapshot,
	RulePreviewSplitLine,
	TransactionRulePreview,
	TransactionRulePreviewRow,
	TransferCounterpartPlan,
} from "@/lib/contracts/transaction-rules";
import { formatCurrency } from "@/lib/currency";
import {
	canShowRuleGoalLink,
	type RuleNames,
	snapshotGoalLinkLabel,
} from "@/lib/transaction-rule-summary";
import { cn } from "@/lib/utils";

export function classificationLabel(
	snapshot: RulePreviewSnapshot,
	names: RuleNames,
) {
	if (snapshot.transferAccountId) {
		return `Transfer ↔ ${names.accounts.get(snapshot.transferAccountId) ?? "Unknown Account"}`;
	}
	if (snapshot.isSplit) return "Split";
	if (snapshot.categoryId) {
		return names.categories.get(snapshot.categoryId) ?? "Unknown Category";
	}
	return UNCATEGORIZED_TRANSACTION_LABELS[names.mode];
}

function transferCounterpartLabel(
	plan: TransferCounterpartPlan,
	accountName: string,
) {
	return plan.action === "link"
		? `Links the existing ${accountName} row from ${plan.date}`
		: `Creates a new ${accountName} row`;
}

function Diff({
	label,
	before,
	after,
}: {
	label: string;
	before: ReactNode;
	after: ReactNode;
}) {
	const changed = before !== after;
	return (
		<div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
			<dt className="text-muted-foreground">{label}</dt>
			<dd className="flex min-w-0 flex-wrap items-center gap-1.5">
				{changed ? (
					<>
						<span className="text-muted-foreground line-through">{before}</span>
						<ArrowRight
							aria-label="becomes"
							className="size-3 shrink-0 text-muted-foreground"
						/>
						<span className="font-medium text-emerald-700 dark:text-emerald-300">
							{after}
						</span>
					</>
				) : (
					<span>{after}</span>
				)}
			</dd>
		</div>
	);
}

/** The lines an Auto-Split gives the row, with the rounding leftover marked. */
function AutoSplitPreviewLines({
	lines,
	names,
}: {
	lines: readonly RulePreviewSplitLine[];
	names: RuleNames;
}) {
	return (
		<div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
			<dt className="text-muted-foreground">Auto-Split</dt>
			<dd>
				<ul aria-label="Split lines" className="space-y-0.5">
					{lines.map((line, index) => (
						<li
							// Lines keep the rule's order.
							// biome-ignore lint/suspicious/noArrayIndexKey: see above
							key={index}
							className="flex items-center gap-1.5"
						>
							<span className="min-w-0 truncate">
								{names.categories.get(line.categoryId) ?? "Unknown Category"}
							</span>
							{line.attributedUserId !== undefined && (
								<span className="rounded-full border px-1.5 py-0.5 text-[10px] text-muted-foreground">
									{line.attributedUserId === null
										? "Shared"
										: (names.members.get(line.attributedUserId) ??
											"Unknown member")}
								</span>
							)}
							<span className="ml-auto font-mono tabular-nums">
								{formatCurrency(line.amount, names.currency)}
							</span>
							{line.residual > 0 && (
								<span
									title="Rounding leftover"
									className="rounded-full border border-amber-500/40 bg-amber-500/10 px-1 font-mono text-[10px] text-amber-800 dark:text-amber-300"
								>
									+{line.residual}¢
								</span>
							)}
						</li>
					))}
				</ul>
			</dd>
		</div>
	);
}

/** One existing row the draft matches, Before → After. */
export function RulePreviewCard({
	row,
	names,
	actions,
}: {
	row: TransactionRulePreviewRow;
	names: RuleNames;
	/** Extra buttons for the card header, such as an X-Ray jump. */
	actions?: ReactNode;
}) {
	const { before, after } = row;
	const addedTags = after.tagIds.filter((id) => !before.tagIds.includes(id));
	const tagName = (id: string) => names.tags.get(id) ?? "Unknown Tag";
	const title = row.originalStatement ?? before.payeeName ?? "Transaction";
	const showGoalLink = canShowRuleGoalLink(names);
	const goalBefore = snapshotGoalLinkLabel(before, names);
	const goalAfter = snapshotGoalLinkLabel(after, names);
	return (
		<article
			aria-label={title}
			className="space-y-2 rounded-xl border bg-card p-3 text-xs shadow-xs"
		>
			<header className="flex flex-wrap items-center gap-1.5">
				<span className="text-muted-foreground">
					{row.date} · {names.accounts.get(before.accountId) ?? "Account"}
				</span>
				{row.reconciled && (
					<Badge variant="outline" className="gap-1 text-[10px]">
						<Lock aria-hidden="true" className="size-2.5" />
						Reconciled
					</Badge>
				)}
				{row.alreadySplit && (
					<Badge variant="outline" className="gap-1 text-[10px]">
						<ShieldAlert aria-hidden="true" className="size-2.5" />
						Already Split
					</Badge>
				)}
				<span className="ml-auto font-mono font-semibold tabular-nums">
					{formatCurrency(before.amount, names.currency)}
				</span>
				{actions}
			</header>
			<p className="truncate font-mono text-[11px]">
				<span className="font-sans text-muted-foreground">
					Original Statement:
				</span>{" "}
				{row.originalStatement ?? "—"}
			</p>
			<dl className="space-y-1">
				<Diff
					label="Payee"
					before={before.payeeName ?? "No Payee"}
					after={after.payeeName ?? "No Payee"}
				/>
				<Diff
					label="Category"
					before={classificationLabel(before, names)}
					after={classificationLabel(after, names)}
				/>
				{after.splitLines && (
					<AutoSplitPreviewLines lines={after.splitLines} names={names} />
				)}
				{row.transferCounterpart && after.transferAccountId && (
					<div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
						<dt className="text-muted-foreground">Other side</dt>
						<dd>
							{transferCounterpartLabel(
								row.transferCounterpart,
								names.accounts.get(after.transferAccountId) ??
									"Unknown Account",
							)}
						</dd>
					</div>
				)}
				{showGoalLink && goalBefore !== goalAfter && (
					<Diff label="Goal" before={goalBefore} after={goalAfter} />
				)}
				{after.tagIds.length > 0 && (
					<div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
						<dt className="text-muted-foreground">Tags</dt>
						<dd className="flex flex-wrap gap-1">
							{after.tagIds.map((id) => (
								<span
									key={id}
									className={cn(
										"rounded-full border px-1.5 py-0.5 text-[10px]",
										addedTags.includes(id) &&
											"border-emerald-500/40 bg-emerald-500/10",
									)}
								>
									{addedTags.includes(id) ? "+" : ""}
									{tagName(id)}
								</span>
							))}
						</dd>
					</div>
				)}
				{before.memo !== after.memo && (
					<Diff
						label="Memo"
						before={before.memo ?? "—"}
						after={after.memo ?? "—"}
					/>
				)}
				{before.isHidden !== after.isHidden && (
					<Diff
						label="Visibility"
						before={
							before.isHidden
								? TRANSACTION_HIDDEN_BADGE_LABELS[names.mode]
								: "Shown"
						}
						after={
							after.isHidden
								? TRANSACTION_HIDDEN_BADGE_LABELS[names.mode]
								: "Shown"
						}
					/>
				)}
				{(before.attributedUserId ?? null) !==
					(after.attributedUserId ?? null) && (
					<Diff
						label="Member Attribution"
						before={
							before.attributedUserId
								? (names.members.get(before.attributedUserId) ??
									"Unknown member")
								: "Shared"
						}
						after={
							after.attributedUserId
								? (names.members.get(after.attributedUserId) ??
									"Unknown member")
								: "Shared"
						}
					/>
				)}
				{(before.reviewStatus !== after.reviewStatus ||
					before.reviewerId !== after.reviewerId) && (
					<Diff
						label="Review"
						before={REVIEW_STATUS_LABELS[before.reviewStatus]}
						after={`${REVIEW_STATUS_LABELS[after.reviewStatus]}${
							after.reviewStatus === "needs_review"
								? ` (${after.reviewerId ? (names.members.get(after.reviewerId) ?? "Unknown Reviewer") : "Anyone"})`
								: ""
						}`}
					/>
				)}
			</dl>
			<ul aria-label="Rules that fired" className="flex flex-wrap gap-1">
				{row.firedRules.map((rule) => (
					<li
						key={rule.order}
						title={rule.ruleName}
						className={cn(
							"rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-semibold",
							rule.isDraft
								? "border-primary bg-primary/10 text-primary"
								: "bg-muted text-muted-foreground",
							rule.stopped &&
								"border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300",
						)}
					>
						#{rule.order}
						{rule.stopped ? " ⛔ STOP" : ""}
						{showGoalLink && rule.guards?.includes("goal_link")
							? ` · ${RULE_TRACE_STATUS_LABELS.goal_link_skipped}`
							: ""}
					</li>
				))}
			</ul>
		</article>
	);
}

/** The editor's right pane: the draft's matches, newest first. */
export function RulePreviewCards({
	preview,
	issues,
	names,
	isFetching,
	isError,
	renderCardActions,
}: {
	preview: TransactionRulePreview | undefined;
	issues: readonly string[];
	names: RuleNames;
	isFetching: boolean;
	isError: boolean;
	renderCardActions?: (row: TransactionRulePreviewRow) => ReactNode;
}) {
	return (
		<section aria-labelledby="rule-preview" className="space-y-3">
			<h3
				id="rule-preview"
				className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
			>
				Live Match Preview
				{preview && issues.length === 0 && (
					<output aria-label="Preview matches">
						{" "}
						({preview.total} {preview.total === 1 ? "match" : "matches"})
					</output>
				)}
				{isFetching && <span className="sr-only"> Updating…</span>}
			</h3>
			{issues.length > 0 ? (
				<p className="text-xs text-muted-foreground">
					Finish the rule to preview its matches.
				</p>
			) : isError ? (
				<p role="alert" className="text-xs text-destructive">
					Unable to preview this rule.
				</p>
			) : preview?.total === 0 ? (
				<p className="text-xs text-muted-foreground">
					No existing transactions match at this position in the cascade.
				</p>
			) : (
				<>
					{preview?.rows.map((row) => (
						<RulePreviewCard
							key={row.transactionId}
							row={row}
							names={names}
							actions={renderCardActions?.(row)}
						/>
					))}
					{preview && preview.total > preview.rows.length && (
						<p className="text-xs text-muted-foreground">
							Showing the newest {preview.rows.length} of {preview.total}.
						</p>
					)}
				</>
			)}
		</section>
	);
}

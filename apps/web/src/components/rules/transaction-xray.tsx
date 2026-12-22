import { Lock, Search, ShieldAlert } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { MoneyInput } from "@/components/money-input";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
	ENTRY_KIND_LABELS,
	ENTRY_KINDS,
	type EntryKind,
	RULE_AMOUNT_DIRECTION_LABELS,
	RULE_FALLBACK_SKIP_REASON_LABELS,
	RULE_GUARD_STATUSES,
	RULE_GUARDS,
	RULE_TRACE_STATUS_LABELS,
	TRANSACTION_HIDDEN_BADGE_LABELS,
	UNCATEGORIZED_TRANSACTION_LABELS,
} from "@/lib/contracts/common";
import type {
	RulePreviewSnapshot,
	TransactionXRayInput,
	TransactionXRay as TransactionXRayResult,
	TransactionXRayStep,
	XRaySandboxTransaction,
} from "@/lib/contracts/transaction-rules";
import { formatCurrency } from "@/lib/currency";
import { useTransactionXRay } from "@/lib/hooks/use-transaction-rules";
import { useTransactions } from "@/lib/hooks/use-transactions";
import {
	canShowRuleGoalLink,
	type RuleNames,
	snapshotGoalLinkLabel,
} from "@/lib/transaction-rule-summary";
import { cn } from "@/lib/utils";
import { IdListPicker, selectClass } from "./rule-editor-fields";
import { classificationLabel } from "./rule-preview-cards";

type Source = TransactionXRayInput["source"];

const SANDBOX_DEBOUNCE_MS = 250;
const PICKER_LIMIT = 25;

/** The trace status as X-Ray words it, e.g. `Halted by #2 Amazon`. */
export function xrayStepLabel(step: TransactionXRayStep): string {
	const label = RULE_TRACE_STATUS_LABELS[step.status];
	// A step's status names its most prominent guard; the rest follow it.
	const guardLabels = RULE_GUARDS.filter(
		(guard) =>
			step.guards.includes(guard) && RULE_GUARD_STATUSES[guard] !== step.status,
	).map((guard) => RULE_TRACE_STATUS_LABELS[RULE_GUARD_STATUSES[guard]]);
	switch (step.status) {
		case "stopped_chain":
		case "transfer_category_skipped":
		case "goal_link_skipped":
			return [RULE_TRACE_STATUS_LABELS.matched, label, ...guardLabels].join(
				" · ",
			);
		case "already_split_guarded":
			return [label, ...guardLabels].join(" · ");
		case "halted":
			return `${label} #${step.haltedByOrder} ${step.haltedByRuleName}`;
		case "condition_not_met":
			return step.failedCondition === null
				? label
				: `${label} · condition ${step.failedCondition}`;
		default:
			return label;
	}
}

const STEP_TONES: Record<TransactionXRayStep["status"], string> = {
	matched: "border-emerald-500/40 bg-emerald-500/10",
	stopped_chain: "border-amber-500/40 bg-amber-500/10",
	already_split_guarded: "border-amber-500/40 bg-amber-500/10",
	transfer_category_skipped: "border-amber-500/40 bg-amber-500/10",
	goal_link_skipped: "border-amber-500/40 bg-amber-500/10",
	halted: "bg-muted/40 text-muted-foreground",
	condition_not_met: "bg-background text-muted-foreground",
	disabled: "bg-muted/40 text-muted-foreground",
	protected_system: "border-sky-500/40 bg-sky-500/10",
};

function useDebounced<T>(value: T, delay: number): T {
	const [debounced, setDebounced] = useState(value);
	useEffect(() => {
		const timer = setTimeout(() => setDebounced(value), delay);
		return () => clearTimeout(timer);
	}, [value, delay]);
	return debounced;
}

/**
 * Settings > Rules' Transaction X-Ray tab: picks a ledger row or builds a
 * Custom Sandbox row, then shows Before → After and each rule's step in the
 * cascade. It only reads, so Viewers can use all of it.
 */
export function TransactionXRay({
	budgetId,
	names,
	initialTransactionId,
}: {
	budgetId: string;
	names: RuleNames;
	/** A ledger row to explain on open, e.g. from an editor preview card. */
	initialTransactionId: string | null;
}) {
	const [source, setSource] = useState<Source>("transaction");
	const [transactionId, setTransactionId] = useState(initialTransactionId);
	const [sandbox, setSandbox] = useState<XRaySandboxTransaction>(() => ({
		originalStatement: null,
		payeeName: null,
		amount: 0,
		accountId: names.accounts.keys().next().value ?? "",
		categoryId: null,
		memo: null,
		tagIds: [],
		reconciled: false,
		alreadySplit: false,
		entryKind: "normal",
	}));
	// Accounts load after the first render.
	const accountId = sandbox.accountId || names.accounts.keys().next().value;
	const debouncedSandbox = useDebounced(
		{ ...sandbox, accountId: accountId ?? "" },
		SANDBOX_DEBOUNCE_MS,
	);
	const input: TransactionXRayInput | null =
		source === "transaction"
			? transactionId
				? { source, transactionId }
				: null
			: debouncedSandbox.accountId
				? { source, transaction: debouncedSandbox }
				: null;
	const xray = useTransactionXRay(budgetId, input);

	return (
		<div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
			<section aria-label="Transaction to inspect" className="space-y-3">
				<fieldset
					aria-label="Transaction source"
					className="flex gap-1 rounded-lg bg-muted p-1"
				>
					{(
						[
							["transaction", "Ledger transaction"],
							["sandbox", "Custom Sandbox"],
						] as const
					).map(([id, label]) => (
						<button
							key={id}
							type="button"
							aria-pressed={source === id}
							onClick={() => setSource(id)}
							className={cn(
								"flex-1 rounded-md px-2 py-1 text-xs font-medium",
								source === id
									? "bg-background text-foreground shadow-xs"
									: "text-muted-foreground",
							)}
						>
							{label}
						</button>
					))}
				</fieldset>
				{source === "transaction" ? (
					<LedgerPicker
						budgetId={budgetId}
						names={names}
						selectedId={transactionId}
						onSelect={setTransactionId}
					/>
				) : (
					<SandboxForm
						sandbox={{ ...sandbox, accountId: accountId ?? "" }}
						names={names}
						onChange={setSandbox}
					/>
				)}
			</section>

			<section aria-label="X-Ray result" className="min-w-0 space-y-4">
				{input === null ? (
					<p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
						Pick a ledger transaction or build a Custom Sandbox one to see how
						the cascade treats it.
					</p>
				) : xray.isError ? (
					<p role="alert" className="text-sm text-destructive">
						Unable to X-Ray this transaction.
					</p>
				) : xray.data ? (
					<XRayResult result={xray.data} names={names} />
				) : (
					<p role="status" className="text-sm text-muted-foreground">
						Running the cascade…
					</p>
				)}
			</section>
		</div>
	);
}

function LedgerPicker({
	budgetId,
	names,
	selectedId,
	onSelect,
}: {
	budgetId: string;
	names: RuleNames;
	selectedId: string | null;
	onSelect: (id: string) => void;
}) {
	const [search, setSearch] = useState("");
	const term = useDebounced(search.trim(), SANDBOX_DEBOUNCE_MS);
	const transactions = useTransactions(budgetId, {
		search: term || undefined,
		limit: PICKER_LIMIT,
	});
	const rows = transactions.data?.transactions ?? [];
	return (
		<div className="space-y-2">
			<div className="relative">
				<Search
					aria-hidden="true"
					className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
				/>
				<Input
					type="search"
					aria-label="Search transactions"
					value={search}
					onChange={(event) => setSearch(event.target.value)}
					placeholder="Search transactions…"
					className="h-8 pl-8 text-xs"
				/>
			</div>
			<ul
				aria-label="Transactions"
				className="max-h-[28rem] space-y-1 overflow-y-auto"
			>
				{rows.map((row) => (
					<li key={row.id}>
						<button
							type="button"
							aria-pressed={row.id === selectedId}
							onClick={() => onSelect(row.id)}
							className={cn(
								"w-full rounded-lg border px-2.5 py-1.5 text-left text-xs",
								row.id === selectedId
									? "border-primary bg-primary/10"
									: "hover:bg-muted",
							)}
						>
							<span className="block truncate font-mono text-[11px]">
								{row.originalStatement ?? row.payeeName ?? "No Payee"}
							</span>
							<span className="flex justify-between text-[11px] text-muted-foreground">
								<span>
									{row.date} · {row.accountName}
								</span>
								<span className="tabular-nums">
									{formatCurrency(row.amount, names.currency)}
								</span>
							</span>
						</button>
					</li>
				))}
				{transactions.isSuccess && rows.length === 0 && (
					<li className="px-2 py-4 text-center text-xs text-muted-foreground">
						No transactions found.
					</li>
				)}
			</ul>
		</div>
	);
}

function Field({
	label,
	htmlFor,
	children,
}: {
	label: string;
	/** Omit when the row's controls carry their own labels. */
	htmlFor?: string;
	children: ReactNode;
}) {
	return (
		<div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-2">
			{htmlFor ? (
				<label htmlFor={htmlFor} className="text-xs font-medium">
					{label}
				</label>
			) : (
				<span className="text-xs font-medium">{label}</span>
			)}
			<div className="flex min-w-0 flex-wrap items-center gap-1.5">
				{children}
			</div>
		</div>
	);
}

function SandboxForm({
	sandbox,
	names,
	onChange,
}: {
	sandbox: XRaySandboxTransaction;
	names: RuleNames;
	onChange: (sandbox: XRaySandboxTransaction) => void;
}) {
	const patch = (next: Partial<XRaySandboxTransaction>) =>
		onChange({ ...sandbox, ...next });
	const text = (value: string) => (value.trim() === "" ? null : value);
	const outflow = sandbox.amount <= 0;
	return (
		<form
			aria-label="Custom Sandbox"
			className="space-y-2 rounded-xl border bg-card p-3"
			onSubmit={(event) => event.preventDefault()}
		>
			<Field label="Original Statement" htmlFor="xray-statement">
				<Input
					id="xray-statement"
					value={sandbox.originalStatement ?? ""}
					onChange={(event) =>
						patch({ originalStatement: text(event.target.value) })
					}
					className="h-8 font-mono text-xs"
				/>
			</Field>
			<Field label="Payee" htmlFor="xray-payee">
				<Input
					id="xray-payee"
					list="xray-payee-names"
					value={sandbox.payeeName ?? ""}
					onChange={(event) => patch({ payeeName: text(event.target.value) })}
					className="h-8 text-xs"
				/>
				<datalist id="xray-payee-names">
					{[...names.payees.values()].map((name) => (
						<option key={name} value={name} />
					))}
				</datalist>
			</Field>
			<Field label="Amount">
				<select
					id="xray-direction"
					aria-label="Direction"
					value={outflow ? "outflow" : "inflow"}
					onChange={(event) =>
						patch({
							amount:
								Math.abs(sandbox.amount) *
								(event.target.value === "outflow" ? -1 : 1),
						})
					}
					className={selectClass}
				>
					{(["outflow", "inflow"] as const).map((direction) => (
						<option key={direction} value={direction}>
							{RULE_AMOUNT_DIRECTION_LABELS[direction]}
						</option>
					))}
				</select>
				<MoneyInput
					label="Amount"
					value={Math.abs(sandbox.amount)}
					currency={names.currency}
					readOnly={false}
					onChange={(minor) => patch({ amount: outflow ? -minor : minor })}
				/>
			</Field>
			<Field label="Account" htmlFor="xray-account">
				<select
					id="xray-account"
					value={sandbox.accountId}
					onChange={(event) => patch({ accountId: event.target.value })}
					className={cn(selectClass, "flex-1")}
				>
					{[...names.accounts].map(([id, name]) => (
						<option key={id} value={id}>
							{name}
						</option>
					))}
				</select>
			</Field>
			<Field label="Category" htmlFor="xray-category">
				<select
					id="xray-category"
					value={sandbox.categoryId ?? ""}
					onChange={(event) =>
						patch({ categoryId: event.target.value || null })
					}
					className={cn(selectClass, "flex-1")}
				>
					<option value="">
						{UNCATEGORIZED_TRANSACTION_LABELS[names.mode]}
					</option>
					{[...names.categories].map(([id, name]) => (
						<option key={id} value={id}>
							{name}
						</option>
					))}
				</select>
			</Field>
			<Field label="Memo" htmlFor="xray-memo">
				<Input
					id="xray-memo"
					value={sandbox.memo ?? ""}
					onChange={(event) => patch({ memo: text(event.target.value) })}
					className="h-8 text-xs"
				/>
			</Field>
			<Field label="Tags">
				<IdListPicker
					label="Add Tags"
					options={names.tags}
					selected={sandbox.tagIds}
					onChange={(tagIds) => patch({ tagIds })}
					readOnly={false}
				/>
			</Field>
			<Field label="Entry type" htmlFor="xray-entry-kind">
				<select
					id="xray-entry-kind"
					value={sandbox.entryKind}
					onChange={(event) =>
						patch({ entryKind: event.target.value as EntryKind })
					}
					className={cn(selectClass, "flex-1")}
				>
					{ENTRY_KINDS.map((kind) => (
						<option key={kind} value={kind}>
							{ENTRY_KIND_LABELS[kind]}
						</option>
					))}
				</select>
			</Field>
			<div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs">
				<label className="inline-flex items-center gap-1.5">
					<input
						type="checkbox"
						checked={sandbox.reconciled}
						onChange={(event) => patch({ reconciled: event.target.checked })}
					/>
					Reconciled
				</label>
				<label className="inline-flex items-center gap-1.5">
					<input
						type="checkbox"
						checked={sandbox.alreadySplit}
						onChange={(event) => patch({ alreadySplit: event.target.checked })}
					/>
					Already split
				</label>
			</div>
		</form>
	);
}

function SnapshotCard({
	title,
	snapshot,
	names,
}: {
	title: string;
	snapshot: RulePreviewSnapshot;
	names: RuleNames;
}) {
	const rows: [string, string][] = [
		["Payee", snapshot.payeeName ?? "No Payee"],
		["Category", classificationLabel(snapshot, names)],
		[
			"Tags",
			snapshot.tagIds.length
				? snapshot.tagIds
						.map((id) => names.tags.get(id) ?? "Unknown Tag")
						.join(", ")
				: "—",
		],
		["Memo", snapshot.memo ?? "—"],
	];
	if (canShowRuleGoalLink(names)) {
		rows.push(["Goal", snapshotGoalLinkLabel(snapshot, names)]);
	}
	if (snapshot.isHidden) {
		rows.push(["Visibility", TRANSACTION_HIDDEN_BADGE_LABELS[names.mode]]);
	}
	return (
		<article aria-label={title} className="rounded-xl border bg-card p-3">
			<h4 className="mb-2 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
				{title}
			</h4>
			<dl className="space-y-1 text-xs">
				{rows.map(([label, value]) => (
					<div
						key={label}
						className="grid grid-cols-[5rem_minmax(0,1fr)] gap-2"
					>
						<dt className="text-muted-foreground">{label}</dt>
						<dd className="truncate">{value}</dd>
					</div>
				))}
			</dl>
		</article>
	);
}

function XRayResult({
	result,
	names,
}: {
	result: TransactionXRayResult;
	names: RuleNames;
}) {
	const { fallback } = result;
	return (
		<>
			<section aria-labelledby="xray-summary" className="space-y-2">
				<header className="flex flex-wrap items-center gap-1.5 text-xs">
					<h3 id="xray-summary" className="font-semibold">
						Before → After
					</h3>
					<span className="font-mono text-muted-foreground">
						{result.originalStatement ?? "No Original Statement"}
					</span>
					{result.date && (
						<span className="text-muted-foreground">· {result.date}</span>
					)}
					{result.reconciled && (
						<Badge variant="outline" className="gap-1 text-[10px]">
							<Lock aria-hidden="true" className="size-2.5" />
							Reconciled
						</Badge>
					)}
					{result.alreadySplit && (
						<Badge variant="outline" className="gap-1 text-[10px]">
							<ShieldAlert aria-hidden="true" className="size-2.5" />
							Already Split
						</Badge>
					)}
					{result.entryKind !== "normal" && (
						<Badge variant="outline" className="text-[10px]">
							{ENTRY_KIND_LABELS[result.entryKind]}
						</Badge>
					)}
					<span className="ml-auto font-mono font-semibold tabular-nums">
						{formatCurrency(result.before.amount, names.currency)}
					</span>
				</header>
				<div className="grid gap-2 sm:grid-cols-2">
					<SnapshotCard title="Before" snapshot={result.before} names={names} />
					<SnapshotCard title="After" snapshot={result.after} names={names} />
				</div>
			</section>

			<section aria-labelledby="xray-trace" className="space-y-2">
				<h3 id="xray-trace" className="text-xs font-semibold">
					Cascade trace
				</h3>
				<ol aria-label="Cascade trace" className="space-y-1.5">
					{result.steps.map((step) => (
						<li
							key={step.ruleId}
							data-status={step.status}
							className={cn(
								"flex items-center gap-2 rounded-lg border px-3 py-2 text-xs",
								STEP_TONES[step.status],
							)}
						>
							<span className="font-mono font-semibold">#{step.order}</span>{" "}
							<span className="min-w-0 flex-1 truncate font-medium">
								{step.ruleName}
							</span>{" "}
							<span className="shrink-0 font-semibold">
								{xrayStepLabel(step)}
							</span>
						</li>
					))}
					<li
						data-status={`fallback_${fallback.status}`}
						className={cn(
							"flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-xs",
							fallback.status === "applied" &&
								"border-emerald-500/40 bg-emerald-500/10",
						)}
					>
						<span className="font-semibold">Payee fallback</span>{" "}
						{fallback.status === "applied" ? (
							<span>
								Applied · {fallback.payeeName} →{" "}
								{names.categories.get(fallback.categoryId) ??
									"Unknown Category"}
							</span>
						) : (
							<span className="text-muted-foreground">
								Not applied ·{" "}
								{RULE_FALLBACK_SKIP_REASON_LABELS[fallback.reason]}
							</span>
						)}
					</li>
				</ol>
				{result.steps.length === 0 && (
					<p className="text-xs text-muted-foreground">
						This Budget has no Transaction Rules yet.
					</p>
				)}
			</section>
		</>
	);
}

import { Link } from "@tanstack/react-router";
import { Lock, Zap } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { TagPillList } from "@/components/tags/tag-pill";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetFooter,
	SheetHeader,
	SheetTitle,
} from "@/components/ui/sheet";
import type { PreviewTransactionRuleInput } from "@/lib/contracts/transaction-rules";
import { useFormatAmount } from "@/lib/hide-amounts";
import {
	useCreateTransactionRule,
	useTransactionRulePreview,
} from "@/lib/hooks/use-transaction-rules";
import {
	type QuickRuleApply,
	type QuickRuleSource,
	quickRuleDraft,
	suggestStatementToken,
} from "./quick-rule-draft";
import { useDebounced } from "./rule-editor-sheet";

const PREVIEW_DEBOUNCE_MS = 250;

/** The quiet row pill that opens the Quick Rule Composer. */
export function MakeRuleButton({
	payeeName,
	onClick,
}: {
	payeeName: string;
	onClick: () => void;
}) {
	return (
		<Button
			type="button"
			size="xs"
			className="gap-1 rounded-full"
			aria-label={`Make Rule from ${payeeName}`}
			onClick={onClick}
		>
			<Zap className="size-3" />
			Make Rule
		</Button>
	);
}

/**
 * Turns a register edit on an imported row into a Transaction Rule that
 * matches its Original Statement. Saves at #1, or hands the draft to the
 * full editor in Settings > Rules.
 */
export function QuickRuleComposer({
	budgetId,
	currency,
	source,
	open,
	onOpenChange,
	onSaved,
}: {
	budgetId: string;
	currency: string;
	source: QuickRuleSource;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onSaved: () => void;
}) {
	const formatAmount = useFormatAmount();
	const [statementText, setStatementText] = useState(() =>
		suggestStatementToken(source.originalStatement),
	);
	const [apply, setApply] = useState<QuickRuleApply>({
		payee: Boolean(source.payee),
		category: Boolean(source.category),
		tags: Boolean(source.tags),
		memo: Boolean(source.memo),
	});
	const draft = useMemo(
		() => quickRuleDraft(source, { statementText, apply }),
		[source, statementText, apply],
	);
	const hasMatch = statementText.trim().length > 0;
	const appliesSomething = Object.values(apply).some(Boolean);

	const previewInput = useDebounced<PreviewTransactionRuleInput | null>(
		useMemo(
			() => (hasMatch ? { rule: draft, position: 0 } : null),
			[draft, hasMatch],
		),
		PREVIEW_DEBOUNCE_MS,
	);
	const preview = useTransactionRulePreview(budgetId, previewInput);
	const rows = preview.data?.rows ?? [];
	const otherRows = rows.filter(
		(row) => row.transactionId !== source.transactionId,
	);
	const otherCount = preview.data
		? preview.data.total - (rows.length - otherRows.length)
		: null;

	const createRule = useCreateTransactionRule(budgetId);
	function save() {
		createRule.mutate({ ...draft, position: 0 }, { onSuccess: onSaved });
	}

	const toggle = (field: keyof QuickRuleApply, label: ReactNode) => (
		<Label className="flex items-center gap-2 font-normal">
			<input
				type="checkbox"
				role="switch"
				className="size-4 accent-primary"
				checked={apply[field]}
				aria-checked={apply[field]}
				onChange={(event) =>
					setApply((prev) => ({ ...prev, [field]: event.target.checked }))
				}
			/>
			{label}
		</Label>
	);

	return (
		<Sheet open={open} onOpenChange={onOpenChange}>
			<SheetContent
				side="right"
				className="data-[side=right]:w-[92vw] data-[side=right]:sm:max-w-lg"
			>
				<SheetHeader>
					<SheetTitle>Quick Rule Composer</SheetTitle>
					<SheetDescription>
						Repeat this edit on future imports. The Transaction Rule saves at #1
						in your rules.
					</SheetDescription>
				</SheetHeader>

				<div className="flex-1 space-y-4 overflow-y-auto px-4 text-sm">
					<div className="space-y-1.5">
						<Label htmlFor="quick-rule-statement">
							IF Original Statement contains
						</Label>
						<Input
							id="quick-rule-statement"
							className="font-mono"
							value={statementText}
							onChange={(event) => setStatementText(event.target.value)}
						/>
					</div>

					<fieldset className="space-y-2 rounded-lg border bg-muted/20 p-3">
						<legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
							THEN apply
						</legend>
						{source.payee &&
							toggle(
								"payee",
								<span>
									Payee → <strong>{source.payee.name}</strong>
								</span>,
							)}
						{source.category &&
							toggle(
								"category",
								<span>
									Category → <strong>{source.category.name}</strong>
								</span>,
							)}
						{source.tags &&
							toggle(
								"tags",
								<span className="flex flex-wrap items-center gap-1">
									Tags + <TagPillList tags={source.tags} size="xs" />
								</span>,
							)}
						{source.memo &&
							toggle(
								"memo",
								<span>
									Memo → <strong>{source.memo}</strong>
								</span>,
							)}
					</fieldset>

					<section className="space-y-1.5">
						<div className="flex items-center justify-between text-xs">
							<h3 className="font-semibold text-muted-foreground">
								Past matches
							</h3>
							{otherCount !== null && (
								<span>
									<output aria-label="Other matching rows">{otherCount}</output>{" "}
									other {otherCount === 1 ? "row" : "rows"}
								</span>
							)}
						</div>
						<ul aria-label="Past matches" className="space-y-1">
							{otherRows.map((row) => (
								<li
									key={row.transactionId}
									className="flex items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-1.5 text-xs"
								>
									<div className="min-w-0">
										<div className="flex items-center gap-1 truncate font-mono">
											{row.reconciled && (
												<Lock
													className="size-3 shrink-0 text-amber-500"
													aria-label="Reconciled"
												/>
											)}
											<span className="truncate">{row.originalStatement}</span>
										</div>
										<div className="text-muted-foreground">{row.date}</div>
									</div>
									<span className="font-mono tabular-nums">
										{formatAmount(row.before.amount, currency)}
									</span>
								</li>
							))}
						</ul>
					</section>
				</div>

				<SheetFooter className="border-t">
					{createRule.error && (
						<p role="alert" className="text-sm text-destructive">
							{createRule.error.message}
						</p>
					)}
					<Link
						to="/budgets/$budgetId/settings/rules"
						params={{ budgetId }}
						search={{ draft }}
						className={buttonVariants({ variant: "outline" })}
					>
						Open in Studio…
					</Link>
					<Button
						type="button"
						disabled={!hasMatch || !appliesSomething || createRule.isPending}
						onClick={save}
					>
						<Zap className="size-3.5" />
						Save Rule
					</Button>
				</SheetFooter>
			</SheetContent>
		</Sheet>
	);
}

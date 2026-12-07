import { Copy } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Sheet,
	SheetContent,
	SheetDescription,
	SheetHeader,
	SheetTitle,
} from "@/components/ui/sheet";
import type { PayeeListItem } from "@/lib/contracts/ledger";
import { useMergePayees } from "@/lib/hooks/use-payees";
import { groupDuplicatePayees } from "@/lib/payee-duplicates";
import {
	defaultMergeSurvivor,
	PayeeNameWithUses,
	PayeeSurvivorPicker,
} from "./payee-survivor-picker";

function groupLabel(payees: PayeeListItem[]): string {
	return payees.map(({ name }) => name).join(", ");
}

/**
 * Settings > Payees' Duplicate Suggestions: a banner, shown only while the
 * scanner finds groups, that opens a drawer with a 1-click Merge per group.
 */
export function PayeeDuplicateSuggestions({
	budgetId,
	payees,
	readOnly,
}: {
	budgetId: string;
	payees: PayeeListItem[];
	readOnly: boolean;
}) {
	const groups = useMemo(() => groupDuplicatePayees(payees), [payees]);
	const [open, setOpen] = useState(false);
	if (groups.length === 0) return null;

	return (
		<section
			aria-label="Duplicate suggestions"
			className="flex items-center gap-3 rounded-lg border bg-muted/40 px-3 py-2 text-sm"
		>
			<Copy aria-hidden="true" className="size-4 shrink-0" />
			<p className="flex-1">
				{groups.length === 1
					? "1 group of possible duplicate payees."
					: `${groups.length} groups of possible duplicate payees.`}
			</p>
			<Button
				type="button"
				size="sm"
				variant="outline"
				onClick={() => setOpen(true)}
			>
				Review
			</Button>
			<Sheet open={open} onOpenChange={setOpen}>
				<SheetContent className="overflow-y-auto">
					<SheetHeader>
						<SheetTitle>Possible duplicates</SheetTitle>
						<SheetDescription>
							{readOnly
								? "These payees have matching names once case, punctuation, store numbers and suffixes like Inc are ignored."
								: "These payees have matching names once case, punctuation, store numbers and suffixes like Inc are ignored. Choose the name to keep and merge."}
						</SheetDescription>
					</SheetHeader>
					<ul className="space-y-3 px-4 pb-4">
						{groups.map((group) => (
							<li key={group.payees.map(({ id }) => id).join(",")}>
								<DuplicateGroup
									budgetId={budgetId}
									payees={group.payees}
									readOnly={readOnly}
								/>
							</li>
						))}
					</ul>
				</SheetContent>
			</Sheet>
		</section>
	);
}

function DuplicateGroup({
	budgetId,
	payees,
	readOnly,
}: {
	budgetId: string;
	payees: PayeeListItem[];
	readOnly: boolean;
}) {
	const mergePayees = useMergePayees(budgetId);
	const [survivorId, setSurvivorId] = useState(
		() => defaultMergeSurvivor(payees)?.id ?? null,
	);
	const label = groupLabel(payees);

	function handleMerge() {
		if (!survivorId) return;
		mergePayees.mutate({
			survivorId,
			sourceIds: payees
				.filter(({ id }) => id !== survivorId)
				.map(({ id }) => id),
		});
	}

	return (
		<fieldset
			aria-label={label}
			disabled={mergePayees.isPending}
			className="space-y-2 rounded-lg border p-3"
		>
			{readOnly ? (
				<ul className="space-y-1">
					{payees.map((payee) => (
						<li key={payee.id} className="flex items-center gap-2">
							<PayeeNameWithUses payee={payee} />
						</li>
					))}
				</ul>
			) : (
				<>
					<p className="text-xs font-medium text-muted-foreground">
						Name to keep
					</p>
					<PayeeSurvivorPicker
						payees={payees}
						survivorId={survivorId}
						onSurvivorChange={setSurvivorId}
					/>
					{mergePayees.error && (
						<p role="alert" className="text-destructive">
							{mergePayees.error.message}
						</p>
					)}
					<Button
						type="button"
						size="sm"
						onClick={handleMerge}
						disabled={!survivorId || mergePayees.isPending}
					>
						Merge
					</Button>
				</>
			)}
		</fieldset>
	);
}

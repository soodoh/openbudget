import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PayeeListItem, PayeeSummary } from "@/lib/contracts/ledger";
import {
	payeeNameCollision,
	useMergePayees,
	useUpdatePayee,
} from "@/lib/hooks/use-payees";
import { PayeeInspectorSection } from "./payee-inspector-section";
import { CreateRenameRuleCheckbox } from "./payee-merge-dialog";

/**
 * Inline rename. Remount it per Payee (`key={payee.id}`) so the draft starts
 * from the selected Payee's name. A name that collides with another Payee
 * offers to merge this Payee into that one instead.
 */
export function PayeeRenameSection({
	payee,
	readOnly,
	onMerged,
}: {
	payee: PayeeListItem;
	readOnly: boolean;
	onMerged?: (survivor: PayeeSummary) => void;
}) {
	const updatePayee = useUpdatePayee(payee.budgetId);
	const mergePayees = useMergePayees(payee.budgetId);
	const [draft, setDraft] = useState(payee.name);
	const [createRenameRule, setCreateRenameRule] = useState(false);
	if (readOnly) return null;
	if (payee.isSystem) {
		return (
			<PayeeInspectorSection title="Name">
				<p className="text-sm text-muted-foreground">
					System payees can't be renamed because the ledger relies on their
					names.
				</p>
			</PayeeInspectorSection>
		);
	}

	const name = draft.trim();
	const inputId = `payee-name-${payee.id}`;
	const pending = updatePayee.isPending || mergePayees.isPending;
	const collision = payeeNameCollision(updatePayee.error);
	function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!name || name === payee.name) return;
		mergePayees.reset();
		updatePayee.mutate({ payeeId: payee.id, name });
	}
	function handleMerge(survivorId: string) {
		mergePayees.mutate(
			{ survivorId, sourceIds: [payee.id], createRenameRule },
			{ onSuccess: (survivor) => onMerged?.(survivor) },
		);
	}

	return (
		<PayeeInspectorSection title="Name">
			<form onSubmit={handleSubmit} className="space-y-2">
				<Label htmlFor={inputId} className="sr-only">
					Payee name
				</Label>
				<div className="flex gap-2">
					<Input
						id={inputId}
						value={draft}
						onChange={(event) => setDraft(event.target.value)}
						disabled={pending}
						required
					/>
					<Button
						type="submit"
						disabled={!name || name === payee.name || pending}
					>
						Rename
					</Button>
				</div>
				<p className="text-xs text-muted-foreground">
					Updates every place this payee is used.
				</p>
				{collision ? (
					<div
						role="alert"
						className="space-y-2 rounded-md border border-destructive/40 p-3 text-sm"
					>
						<p>{updatePayee.error?.message}.</p>
						<p className="text-muted-foreground">
							{`Merge "${payee.name}" into "${collision.name}" instead? Its transactions, splits and scheduled transactions move to "${collision.name}", which keeps its own name and settings, and "${payee.name}" is deleted.`}
						</p>
						<CreateRenameRuleCheckbox
							checked={createRenameRule}
							disabled={pending}
							onCheckedChange={setCreateRenameRule}
							sources={[payee]}
							survivorName={collision.name}
						/>
						{mergePayees.error && (
							<p className="text-destructive">{mergePayees.error.message}</p>
						)}
						<div className="flex gap-2">
							<Button
								type="button"
								size="sm"
								onClick={() => handleMerge(collision.id)}
								disabled={pending}
							>
								Merge into "{collision.name}"
							</Button>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								onClick={() => {
									updatePayee.reset();
									mergePayees.reset();
								}}
								disabled={pending}
							>
								Cancel
							</Button>
						</div>
					</div>
				) : (
					updatePayee.error && (
						<p role="alert" className="text-sm text-destructive">
							{updatePayee.error.message}
						</p>
					)
				)}
			</form>
		</PayeeInspectorSection>
	);
}

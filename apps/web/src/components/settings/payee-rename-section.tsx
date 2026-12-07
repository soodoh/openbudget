import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PayeeListItem } from "@/lib/contracts/ledger";
import { useUpdatePayee } from "@/lib/hooks/use-payees";
import { PayeeInspectorSection } from "./payee-inspector-section";

/**
 * Inline rename. Remount it per Payee (`key={payee.id}`) so the draft starts
 * from the selected Payee's name.
 */
export function PayeeRenameSection({
	payee,
	readOnly,
}: {
	payee: PayeeListItem;
	readOnly: boolean;
}) {
	const updatePayee = useUpdatePayee(payee.budgetId);
	const [draft, setDraft] = useState(payee.name);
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
	function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!name || name === payee.name) return;
		updatePayee.mutate({ payeeId: payee.id, name });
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
						disabled={updatePayee.isPending}
						required
					/>
					<Button
						type="submit"
						disabled={!name || name === payee.name || updatePayee.isPending}
					>
						Rename
					</Button>
				</div>
				<p className="text-xs text-muted-foreground">
					Updates every transaction, split, and scheduled transaction that uses
					this payee.
				</p>
				{updatePayee.error && (
					<p role="alert" className="text-sm text-destructive">
						{updatePayee.error.message}
					</p>
				)}
			</form>
		</PayeeInspectorSection>
	);
}

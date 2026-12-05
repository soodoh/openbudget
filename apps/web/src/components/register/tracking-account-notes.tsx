import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { AccountSummary } from "@/lib/contracts/ledger";
import { useUpdateAccount } from "@/lib/hooks/use-accounts";
import { AccountNotesField } from "./account-notes-field";

interface TrackingAccountNotesProps {
	budgetId: string;
	account: AccountSummary;
	readOnly: boolean;
}

export function TrackingAccountNotes({
	budgetId,
	account,
	readOnly,
}: TrackingAccountNotesProps) {
	const savedNotes = account.notes ?? "";
	const [draft, setDraft] = useState(savedNotes);
	const [error, setError] = useState<string | null>(null);
	const updateAccount = useUpdateAccount(budgetId);

	useEffect(() => {
		setDraft(savedNotes);
	}, [savedNotes]);

	const nextNotes = draft.trim();

	if (readOnly) {
		return (
			<div
				className="space-y-1 border-t pt-3"
				data-testid="account-notes-section"
			>
				<p className="text-xs font-medium text-muted-foreground">
					Account Notes
				</p>
				<p className="whitespace-pre-wrap text-sm text-muted-foreground">
					{account.notes ?? "No notes."}
				</p>
			</div>
		);
	}

	function handleSave(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (nextNotes === savedNotes || updateAccount.isPending) return;
		setError(null);
		updateAccount.mutate(
			{
				accountId: account.id,
				notes: nextNotes || null,
			},
			{
				onError: (err) =>
					setError(
						err instanceof Error ? err.message : "Failed to save account notes",
					),
			},
		);
	}

	return (
		<form
			onSubmit={handleSave}
			className="space-y-2 border-t pt-3"
			data-testid="account-notes-section"
		>
			<AccountNotesField
				id="tracking-account-notes"
				value={draft}
				onChange={(value) => {
					setDraft(value);
					setError(null);
				}}
				disabled={updateAccount.isPending}
				rows={2}
				placeholder="Add notes (e.g., property address, VIN, valuation details)"
				labelClassName="text-xs font-medium text-muted-foreground"
				className="space-y-2"
				headerAction={
					<Button
						type="submit"
						variant="outline"
						size="xs"
						disabled={nextNotes === savedNotes || updateAccount.isPending}
					>
						{updateAccount.isPending ? "Saving..." : "Save Notes"}
					</Button>
				}
			/>
			{error && (
				<p role="alert" className="text-xs text-destructive">
					{error}
				</p>
			)}
		</form>
	);
}

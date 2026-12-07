import { Label } from "@/components/ui/label";
import type { PayeeListItem } from "@/lib/contracts/ledger";
import { useUpdatePayee } from "@/lib/hooks/use-payees";
import { PayeeInspectorSection } from "./payee-inspector-section";

/** Hide from autocomplete. Viewers see the current setting read-only. */
export function PayeeHideSection({
	payee,
	readOnly,
}: {
	payee: PayeeListItem;
	readOnly: boolean;
}) {
	const updatePayee = useUpdatePayee(payee.budgetId);
	return (
		<PayeeInspectorSection title="Autocomplete">
			<Label className="flex items-center gap-2">
				<input
					type="checkbox"
					role="switch"
					className="size-4 accent-primary"
					checked={payee.isHidden}
					aria-checked={payee.isHidden}
					disabled={readOnly || updatePayee.isPending}
					onChange={(event) =>
						updatePayee.mutate({
							payeeId: payee.id,
							isHidden: event.target.checked,
						})
					}
				/>
				Hide from autocomplete
			</Label>
			<p className="text-xs text-muted-foreground">
				Hidden payees aren't suggested when you enter transactions or schedules.
				Existing entries keep this payee, and typing its exact name still uses
				it.
			</p>
			{updatePayee.error && (
				<p role="alert" className="text-sm text-destructive">
					{updatePayee.error.message}
				</p>
			)}
		</PayeeInspectorSection>
	);
}

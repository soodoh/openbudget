import { useState } from "react";
import { EditAccountDialog } from "@/components/register/edit-account-dialog";
import { Button } from "@/components/ui/button";
import type { PlannerLoan } from "./use-planner-loans";

/** Opens a debt's account to enter the terms the **Loan Planner** needs. */
export function AddTermsButton({
	budgetId,
	loan,
	currency,
	disabled,
	nameDebt = false,
}: {
	budgetId: string;
	loan: PlannerLoan;
	currency: string;
	disabled: boolean;
	/** Names the debt to assistive technology, where several buttons show. */
	nameDebt?: boolean;
}) {
	const [editing, setEditing] = useState(false);
	const label = loan.kind === "card" ? "Add card terms" : "Add loan terms";
	return (
		<>
			<Button
				type="button"
				size="sm"
				disabled={disabled}
				aria-label={nameDebt ? `${label} for ${loan.account.name}` : undefined}
				onClick={() => setEditing(true)}
			>
				{label}
			</Button>
			<EditAccountDialog
				budgetId={budgetId}
				account={loan.account}
				currency={currency}
				open={editing}
				onOpenChange={setEditing}
			/>
		</>
	);
}

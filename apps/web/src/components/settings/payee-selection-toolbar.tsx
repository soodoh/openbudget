import { Button } from "@/components/ui/button";

/**
 * Actions on the Payees checked in the Settings > Payees list. Bulk actions
 * (Merge, Select Unused, …) are passed as children and read the same selection.
 * Renders nothing for Viewers.
 */
export function PayeeSelectionToolbar({
	selectedCount,
	onClear,
	readOnly,
	children,
}: {
	selectedCount: number;
	onClear: () => void;
	readOnly: boolean;
	children: React.ReactNode;
}) {
	if (readOnly) return null;
	return (
		<div
			role="toolbar"
			aria-label="Payee actions"
			className="flex min-h-9 flex-wrap items-center gap-2"
		>
			{children}
			{selectedCount > 0 && (
				<>
					<span className="text-sm text-muted-foreground">
						{selectedCount} selected
					</span>
					<Button type="button" size="sm" variant="ghost" onClick={onClear}>
						Clear selection
					</Button>
				</>
			)}
		</div>
	);
}

import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export function BudgetError({
	message,
	onDismiss,
}: {
	message: string;
	onDismiss: () => void;
}) {
	return (
		<Alert variant="destructive" className="border-destructive/40">
			<AlertDescription>{message}</AlertDescription>
			<AlertAction>
				<Button variant="ghost" size="xs" onClick={onDismiss}>
					Dismiss
				</Button>
			</AlertAction>
		</Alert>
	);
}

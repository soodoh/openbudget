import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";

export function BankSyncSettingsLink({ budgetId }: { budgetId: string }) {
	return (
		<Card id="bank-sync">
			<CardHeader>
				<CardTitle>
					<h2>Bank Sync</h2>
				</CardTitle>
				<CardDescription>
					Connect banks to import balances and transactions automatically, and
					see the health of each Bank Connection.
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Link
					to="/budgets/$budgetId/settings/bank-sync"
					params={{ budgetId }}
					className={buttonVariants({ variant: "outline" })}
				>
					Manage Bank Sync
					<ChevronRight aria-hidden="true" />
				</Link>
			</CardContent>
		</Card>
	);
}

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

export function PayeesSettingsLink({ budgetId }: { budgetId: string }) {
	return (
		<Card id="payees">
			<CardHeader>
				<CardTitle>
					<h2>Payees</h2>
				</CardTitle>
				<CardDescription>
					Search the payees in this budget, see where each one is used, and
					rename them.
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Link
					to="/budgets/$budgetId/settings/payees"
					params={{ budgetId }}
					className={buttonVariants({ variant: "outline" })}
				>
					Manage Payees
					<ChevronRight aria-hidden="true" />
				</Link>
			</CardContent>
		</Card>
	);
}

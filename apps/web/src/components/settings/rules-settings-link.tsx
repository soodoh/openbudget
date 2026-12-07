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

export function RulesSettingsLink({ budgetId }: { budgetId: string }) {
	return (
		<Card id="rules">
			<CardHeader>
				<CardTitle>
					<h2>Transaction Rules</h2>
				</CardTitle>
				<CardDescription>
					Rename, categorize, and tag imported transactions automatically, in
					the order you choose.
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Link
					to="/budgets/$budgetId/settings/rules"
					params={{ budgetId }}
					className={buttonVariants({ variant: "outline" })}
				>
					Manage Rules
					<ChevronRight aria-hidden="true" />
				</Link>
			</CardContent>
		</Card>
	);
}

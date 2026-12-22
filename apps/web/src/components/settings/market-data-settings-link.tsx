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

export function MarketDataSettingsLink({ budgetId }: { budgetId: string }) {
	return (
		<Card id="market-data">
			<CardHeader>
				<CardTitle>
					<h2>Market Data</h2>
				</CardTitle>
				<CardDescription>
					Choose where market prices and exchange rates for Holdings come from.
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Link
					to="/budgets/$budgetId/settings/market-data"
					params={{ budgetId }}
					className={buttonVariants({ variant: "outline" })}
				>
					Manage Market Data
					<ChevronRight aria-hidden="true" />
				</Link>
			</CardContent>
		</Card>
	);
}

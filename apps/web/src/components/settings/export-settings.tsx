import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { type ExportFormat, useExportBudget } from "@/lib/hooks/use-exports";

const downloads: Record<ExportFormat, string> = {
	csv: "Transactions (CSV)",
	"assignments-csv": "Budget Assignments (CSV)",
	json: "Full Budget Snapshot (JSON)",
};

export function ExportSettings({ budgetId }: { budgetId: string }) {
	const exportBudget = useExportBudget(budgetId);
	return (
		<Card>
			<CardHeader>
				<CardTitle>
					<h2>Data Export</h2>
				</CardTitle>
				<CardDescription>
					Download a copy of your data for spreadsheets or your records.
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-3">
				<div className="flex flex-wrap gap-2">
					{(Object.keys(downloads) as ExportFormat[]).map((format) => (
						<Button
							key={format}
							variant="outline"
							disabled={exportBudget.isPending}
							onClick={() => exportBudget.mutate({ format })}
						>
							<Download />
							{exportBudget.isPending &&
							exportBudget.variables.format === format
								? "Preparing…"
								: downloads[format]}
						</Button>
					))}
				</div>
				{exportBudget.error && (
					<p role="alert" className="text-destructive">
						{exportBudget.error.message}
					</p>
				)}
			</CardContent>
		</Card>
	);
}

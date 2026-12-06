import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import {
	CSV_EXPORTS_DISABLED_MESSAGE,
	type ExportFormat,
	exportFormats,
	isCsvExport,
} from "@/lib/contracts/export";
import { useHideAmounts } from "@/lib/hide-amounts";
import { useExportBudget } from "@/lib/hooks/use-exports";

const downloads: Record<ExportFormat, string> = {
	csv: "Transactions (CSV)",
	"assignments-csv": "Budget Assignments (CSV)",
	json: "Full Budget Snapshot (JSON)",
};

export function ExportSettings({ budgetId }: { budgetId: string }) {
	const exportBudget = useExportBudget(budgetId);
	const hideAmounts = useHideAmounts();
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
					{exportFormats.map((format) => (
						<Button
							key={format}
							variant="outline"
							disabled={
								exportBudget.isPending || (hideAmounts && isCsvExport(format))
							}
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
				{hideAmounts && (
					<p className="text-sm text-muted-foreground">
						{CSV_EXPORTS_DISABLED_MESSAGE}
					</p>
				)}
				{exportBudget.error && (
					<p role="alert" className="text-destructive">
						{exportBudget.error.message}
					</p>
				)}
			</CardContent>
		</Card>
	);
}

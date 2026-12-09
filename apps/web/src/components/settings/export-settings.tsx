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
	BACKUP_EXCLUSIONS,
	EXPORTS_DISABLED_MESSAGE,
	type ExportFormat,
	exportFormats,
} from "@/lib/contracts/export";
import { useHideAmounts } from "@/lib/hide-amounts";
import { useExportBudget } from "@/lib/hooks/use-exports";

const downloads: Record<ExportFormat, string> = {
	csv: "Transactions (CSV)",
	"assignments-csv": "Budget Assignments (CSV)",
	json: "Backup (JSON)",
};

function formatList(items: readonly string[]): string {
	return items.length < 2
		? items.join("")
		: `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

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
							disabled={exportBudget.isPending || hideAmounts}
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
				<p className="text-sm text-muted-foreground">
					The JSON file is a metadata-only backup of this Budget. It leaves out{" "}
					{formatList(BACKUP_EXCLUSIONS)}.
				</p>
				{hideAmounts && (
					<p className="text-sm text-muted-foreground">
						{EXPORTS_DISABLED_MESSAGE}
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

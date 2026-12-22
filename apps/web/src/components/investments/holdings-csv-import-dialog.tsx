import { AlertCircle, CheckCircle2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { INVESTMENT_ASSET_CLASS_LABELS } from "@/lib/contracts/common";
import {
	HOLDINGS_CSV_OPTIONAL_COLUMNS,
	HOLDINGS_CSV_REQUIRED_COLUMNS,
	type HoldingsCsvImportResult,
	type HoldingsCsvPreview,
} from "@/lib/contracts/investments";
import {
	AMOUNT_MASK,
	useFormatAmount,
	useHideAmounts,
} from "@/lib/hide-amounts";
import {
	useImportHoldingsCsv,
	usePreviewHoldingsCsv,
} from "@/lib/hooks/use-investments";

const COLUMNS = [
	...HOLDINGS_CSV_REQUIRED_COLUMNS,
	...HOLDINGS_CSV_OPTIONAL_COLUMNS,
].join(",");

function plural(count: number): string {
	return `${count} holding${count === 1 ? "" : "s"}`;
}

interface HoldingsCsvImportDialogProps {
	budgetId: string;
	accountId: string;
	accountName: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

export function HoldingsCsvImportDialog({
	budgetId,
	accountId,
	accountName,
	open,
	onOpenChange,
}: HoldingsCsvImportDialogProps) {
	const hideAmounts = useHideAmounts();
	const formatAmount = useFormatAmount();
	const previewCsv = usePreviewHoldingsCsv(budgetId, accountId);
	const importCsv = useImportHoldingsCsv(budgetId, accountId);
	const [contents, setContents] = useState("");
	const [fileName, setFileName] = useState<string | null>(null);
	const [preview, setPreview] = useState<HoldingsCsvPreview | null>(null);
	const [result, setResult] = useState<HoldingsCsvImportResult | null>(null);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		setContents("");
		setFileName(null);
		setPreview(null);
		setResult(null);
		setError(null);
	}, [open]);

	function changeContents(next: string) {
		setContents(next);
		setPreview(null);
		setError(null);
	}

	async function handleFileSelected(
		event: React.ChangeEvent<HTMLInputElement>,
	) {
		const file = event.target.files?.[0];
		if (!file) return;
		setFileName(file.name);
		setResult(null);
		try {
			changeContents(await file.text());
		} catch {
			setError("Failed to read CSV file.");
		}
	}

	function handlePreview() {
		if (!contents.trim()) {
			setError(`Provide Holdings CSV content (${COLUMNS}).`);
			return;
		}
		setError(null);
		setResult(null);
		previewCsv.mutate(
			{ contents },
			{
				onSuccess: setPreview,
				onError: (err) =>
					setError(
						err instanceof Error ? err.message : "Failed to preview CSV",
					),
			},
		);
	}

	function handleImport(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!preview || preview.errorCount > 0) return;
		setError(null);
		importCsv.mutate(
			{ contents },
			{
				onSuccess: (imported) => {
					setResult(imported);
					setPreview(null);
					setContents("");
					setFileName(null);
				},
				onError: (err) =>
					setError(
						err instanceof Error ? err.message : "Failed to import holdings",
					),
			},
		);
	}

	const importable = preview ? preview.createCount + preview.updateCount : 0;
	const busy = previewCsv.isPending || importCsv.isPending;
	const quantityText = (value: string | null) =>
		value === null ? "—" : hideAmounts ? AMOUNT_MASK : value;
	const money = (value: number | null, currency: string | null) =>
		value === null ? "—" : formatAmount(value, currency ?? "USD");

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-3xl">
				<DialogHeader>
					<DialogTitle>Import CSV Holdings</DialogTitle>
					<DialogDescription>
						Upload or paste a CSV with <code>{COLUMNS}</code> columns for{" "}
						{accountName}. Rows whose symbol matches a holding update it; others
						are added. Nothing is imported unless every row is valid.
					</DialogDescription>
				</DialogHeader>

				<form onSubmit={handleImport} className="space-y-4">
					<div className="space-y-1.5">
						<Label htmlFor="holdings-csv-file">CSV File (optional)</Label>
						<Input
							id="holdings-csv-file"
							type="file"
							accept=".csv,text/csv"
							onChange={(event) => void handleFileSelected(event)}
							disabled={busy}
						/>
						{fileName && (
							<p className="text-xs text-muted-foreground">
								Loaded file: {fileName}
							</p>
						)}
					</div>

					<div className="space-y-1.5">
						<Label htmlFor="holdings-csv-text">CSV Content</Label>
						<textarea
							id="holdings-csv-text"
							rows={6}
							value={contents}
							onChange={(event) => changeContents(event.target.value)}
							disabled={busy}
							placeholder={`${COLUMNS}\nVTI,Vanguard Total Stock Market,us_equity,12.5,220.50,USD,`}
							className="w-full rounded-lg border border-input bg-background px-3 py-2 font-mono text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
						/>
					</div>

					{error && (
						<Alert variant="destructive">
							<AlertCircle className="size-4" />
							<AlertDescription>{error}</AlertDescription>
						</Alert>
					)}

					{result && (
						<Alert data-testid="holdings-csv-import-success">
							<CheckCircle2 className="size-4 text-emerald-600" />
							<AlertDescription>
								Imported {plural(result.importedCount)} ({result.createdCount}{" "}
								added, {result.updatedCount} updated).
							</AlertDescription>
						</Alert>
					)}

					{preview && (
						<div className="space-y-2" data-testid="holdings-csv-preview">
							<p className="text-xs text-muted-foreground">
								{preview.createCount} to add, {preview.updateCount} to update
								{preview.errorCount > 0
									? `, ${preview.errorCount} with errors — fix them and preview again`
									: ""}
								.
							</p>
							<div className="overflow-x-auto rounded-lg border">
								<table
									className="w-full text-left text-xs"
									aria-label="Holdings CSV preview"
								>
									<thead className="border-b bg-muted/50 text-muted-foreground">
										<tr>
											<th className="px-2 py-1.5 font-medium">Row</th>
											<th className="px-2 py-1.5 font-medium">Action</th>
											<th className="px-2 py-1.5 font-medium">Symbol</th>
											<th className="px-2 py-1.5 font-medium">Name</th>
											<th className="px-2 py-1.5 font-medium">Asset Class</th>
											<th className="px-2 py-1.5 text-right font-medium">
												Qty
											</th>
											<th className="px-2 py-1.5 text-right font-medium">
												Avg Cost
											</th>
											<th className="px-2 py-1.5 text-right font-medium">
												Manual Price
											</th>
										</tr>
									</thead>
									<tbody className="divide-y">
										{preview.rows.map((row) =>
											row.errors.length > 0 ? (
												<tr
													key={row.rowNumber}
													data-testid={`holdings-csv-preview-row-${row.rowNumber}`}
													className="bg-destructive/5 text-destructive"
												>
													<td className="px-2 py-1.5" colSpan={8}>
														Row {row.rowNumber}: {row.errors.join("; ")}
													</td>
												</tr>
											) : (
												<tr
													key={row.rowNumber}
													data-testid={`holdings-csv-preview-row-${row.rowNumber}`}
												>
													<td className="px-2 py-1.5 font-mono">
														{row.rowNumber}
													</td>
													<td className="px-2 py-1.5">
														{row.action === "update" ? "Update" : "Add"}
													</td>
													<td className="px-2 py-1.5 font-mono">
														{row.symbol ?? "Custom"}
													</td>
													<td className="px-2 py-1.5">{row.name}</td>
													<td className="px-2 py-1.5">
														{row.assetClass
															? INVESTMENT_ASSET_CLASS_LABELS[row.assetClass]
															: "—"}
													</td>
													<td className="px-2 py-1.5 text-right font-mono tabular-nums">
														{quantityText(row.quantity)}
													</td>
													<td className="px-2 py-1.5 text-right font-mono tabular-nums">
														{money(row.averageCostBasis, row.quoteCurrency)}
													</td>
													<td className="px-2 py-1.5 text-right font-mono tabular-nums">
														{money(row.manualPrice, row.quoteCurrency)}
													</td>
												</tr>
											),
										)}
									</tbody>
								</table>
							</div>
						</div>
					)}

					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => onOpenChange(false)}
						>
							Close
						</Button>
						<Button
							type="button"
							variant="outline"
							onClick={handlePreview}
							disabled={busy}
						>
							Preview
						</Button>
						<Button
							type="submit"
							disabled={
								busy || !preview || preview.errorCount > 0 || importable === 0
							}
						>
							{importCsv.isPending
								? "Importing..."
								: `Import ${plural(importable)}`}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

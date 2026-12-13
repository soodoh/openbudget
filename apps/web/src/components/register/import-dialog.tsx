import {
	AlertCircle,
	CheckCircle2,
	FileSpreadsheet,
	Save,
	Upload,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import type { AccountSummary } from "@/lib/contracts/ledger";
import type {
	ImportColumnMap,
	ImportCommitInput,
	ImportCommitResponse,
	ImportFileType,
	ImportPreviewResponse,
} from "@/lib/contracts/planning";
import {
	type BuiltInCsvPreset,
	type CsvAmountMode,
	detectCsvColumns,
	extractCsvHeaders,
	inferCsvAmountMode,
} from "@/lib/csv-import";
import { formatCurrency } from "@/lib/currency";
import {
	useCommitImport,
	useCreateImportMapping,
	useImportMappings,
	usePreviewImport,
} from "@/lib/hooks/use-imports";
import { cn } from "@/lib/utils";

const UNMAPPED_VALUE = "__unmapped__";
const NO_PRESET_VALUE = "__none__";

function hasAnyMappedCsvColumn(columnMap: ImportColumnMap): boolean {
	return Boolean(
		columnMap.date ||
			columnMap.amount ||
			columnMap.inflow ||
			columnMap.outflow ||
			columnMap.payee ||
			columnMap.originalStatement ||
			columnMap.memo ||
			columnMap.importId,
	);
}

interface ImportDialogProps {
	budgetId: string;
	accounts: AccountSummary[];
	defaultAccountId?: string;
	currency: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

export function ImportDialog({
	budgetId,
	accounts,
	defaultAccountId,
	currency,
	open,
	onOpenChange,
}: ImportDialogProps) {
	const openAccounts = useMemo(
		() => accounts.filter((a) => !a.closed),
		[accounts],
	);

	const [accountId, setAccountId] = useState(
		defaultAccountId ?? openAccounts[0]?.id ?? "",
	);
	const [fileType, setFileType] = useState<ImportFileType>("csv");
	const [fileName, setFileName] = useState<string | null>(null);
	const [contents, setContents] = useState("");
	const [inputMode, setInputMode] = useState<"file" | "paste">("file");
	const [isDragging, setIsDragging] = useState(false);

	// CSV Column mapping state
	const [selectedPresetId, setSelectedPresetId] = useState("");
	const [detectedPreset, setDetectedPreset] = useState<BuiltInCsvPreset | null>(
		null,
	);
	const [presetName, setPresetName] = useState("");
	const [amountMode, setAmountMode] = useState<CsvAmountMode>("single");
	const [columnMap, setColumnMap] = useState<ImportColumnMap>({ date: "" });

	// Preview & commit results
	const [preview, setPreview] = useState<ImportPreviewResponse | null>(null);
	const [previewedPayload, setPreviewedPayload] =
		useState<ImportCommitInput | null>(null);
	const [commitResult, setCommitResult] = useState<ImportCommitResponse | null>(
		null,
	);
	const [error, setError] = useState<string | null>(null);
	const [isReadingFile, setIsReadingFile] = useState(false);

	const fileInputRef = useRef<HTMLInputElement>(null);
	const fileReadIdRef = useRef(0);
	const wasOpenRef = useRef(false);
	const previewRequestIdRef = useRef(0);

	const { data: mappings = [] } = useImportMappings(budgetId);
	const createMapping = useCreateImportMapping(budgetId);
	const previewImport = usePreviewImport(budgetId);
	const commitImport = useCommitImport(budgetId);

	const csvMappings = useMemo(
		() => mappings.filter((m) => m.fileType === "csv"),
		[mappings],
	);

	function invalidatePreview() {
		previewRequestIdRef.current += 1;
		setPreview(null);
		setPreviewedPayload(null);
		setCommitResult(null);
	}

	useEffect(() => {
		const justOpened = open && !wasOpenRef.current;
		wasOpenRef.current = open;
		if (!justOpened) return;

		previewRequestIdRef.current += 1;
		setAccountId(defaultAccountId ?? openAccounts[0]?.id ?? "");
		setFileType("csv");
		setFileName(null);
		setContents("");
		setInputMode("file");
		setSelectedPresetId("");
		setDetectedPreset(null);
		setPresetName("");
		setAmountMode("single");
		setColumnMap({ date: "" });
		setPreview(null);
		setPreviewedPayload(null);
		setCommitResult(null);
		setError(null);
	}, [open, defaultAccountId, openAccounts]);

	useEffect(() => {
		if (open && !accountId && openAccounts.length > 0) {
			setAccountId(defaultAccountId ?? openAccounts[0].id);
		}
	}, [open, accountId, defaultAccountId, openAccounts]);

	const detectedColumns = useMemo(() => {
		if (fileType !== "csv") return [];
		if (preview?.columns && preview.columns.length > 0) return preview.columns;
		if (!contents.trim()) return [];
		return extractCsvHeaders(contents);
	}, [fileType, preview, contents]);

	function applyDetectedCsvHeaders(headers: readonly string[]) {
		const detected = detectCsvColumns(headers);
		setColumnMap(detected.columnMap);
		setAmountMode(detected.amountMode);
		setDetectedPreset(detected.preset);
		setSelectedPresetId("");
	}

	function applyContents(nextContents: string, nextFileName?: string) {
		setContents(nextContents);
		invalidatePreview();
		setError(null);

		let detectedType: ImportFileType = fileType;
		if (nextFileName) {
			setFileName(nextFileName);
			const lower = nextFileName.toLowerCase();
			if (lower.endsWith(".ofx") || lower.endsWith(".qfx")) {
				detectedType = "ofx";
			} else if (lower.endsWith(".csv")) {
				detectedType = "csv";
			}
		} else if (/<(?:ofx|stmttrn)\b/i.test(nextContents)) {
			detectedType = "ofx";
		}

		setFileType(detectedType);

		if (detectedType === "csv" && nextContents.trim()) {
			const headers = extractCsvHeaders(nextContents);
			if (headers.length > 0) {
				applyDetectedCsvHeaders(headers);
			} else {
				setColumnMap({ date: "" });
				setDetectedPreset(null);
			}
		} else {
			setDetectedPreset(null);
		}
	}

	async function handleFileSelected(file: File | undefined) {
		if (!file) return;
		const readId = ++fileReadIdRef.current;
		invalidatePreview();
		setError(null);
		setIsReadingFile(true);
		try {
			const text = await file.text();
			if (readId !== fileReadIdRef.current) return;
			applyContents(text, file.name);
		} catch {
			if (readId !== fileReadIdRef.current) return;
			setError("Failed to read the selected file.");
		} finally {
			if (readId === fileReadIdRef.current) {
				setIsReadingFile(false);
			}
		}
	}

	function handleSelectPreset(presetId: string | null) {
		if (!presetId || presetId === NO_PRESET_VALUE) {
			setSelectedPresetId("");
			return;
		}
		const preset = csvMappings.find((m) => m.id === presetId);
		if (!preset) return;
		setSelectedPresetId(preset.id);
		setDetectedPreset(null);
		setColumnMap(preset.columnMap);
		setAmountMode(inferCsvAmountMode(preset.columnMap));
		invalidatePreview();
	}

	function buildEffectiveColumnMap(): ImportColumnMap | undefined {
		if (fileType !== "csv") return undefined;
		const map: ImportColumnMap = { date: columnMap.date };
		if (amountMode === "single") {
			if (columnMap.amount) map.amount = columnMap.amount;
		} else {
			if (columnMap.inflow) map.inflow = columnMap.inflow;
			if (columnMap.outflow) map.outflow = columnMap.outflow;
		}
		if (columnMap.payee) map.payee = columnMap.payee;
		if (columnMap.originalStatement) {
			map.originalStatement = columnMap.originalStatement;
		}
		if (columnMap.memo) map.memo = columnMap.memo;
		if (columnMap.importId) map.importId = columnMap.importId;
		return map;
	}

	function handleSavePreset() {
		const trimmed = presetName.trim();
		const effectiveMap = buildEffectiveColumnMap();
		if (!trimmed || !effectiveMap?.date) {
			setError("Enter a preset name and map at least the Date column.");
			return;
		}
		setError(null);
		createMapping.mutate(
			{
				name: trimmed,
				fileType: "csv",
				columnMap: effectiveMap,
			},
			{
				onSuccess: (created) => {
					setPresetName("");
					setSelectedPresetId(created.id);
					setDetectedPreset(null);
				},
				onError: (err) => {
					setError(
						err instanceof Error ? err.message : "Failed to save preset",
					);
				},
			},
		);
	}

	function handlePreview() {
		if (!accountId) {
			setError("Select a target account.");
			return;
		}
		if (!contents.trim()) {
			setError("Upload a file or paste CSV/OFX contents first.");
			return;
		}

		const effectiveMap = buildEffectiveColumnMap();
		const payload: ImportCommitInput = {
			accountId,
			fileType,
			contents,
			...(effectiveMap?.date ? { columnMap: effectiveMap } : {}),
		};

		const requestId = ++previewRequestIdRef.current;
		setError(null);
		setPreview(null);
		setPreviewedPayload(null);
		setCommitResult(null);

		previewImport.mutate(payload, {
			onSuccess: (result) => {
				if (previewRequestIdRef.current !== requestId) return;
				setPreview(result);
				setPreviewedPayload(payload);
				if (
					fileType === "csv" &&
					result.columns.length > 0 &&
					!hasAnyMappedCsvColumn(columnMap)
				) {
					applyDetectedCsvHeaders(result.columns);
				}
			},
			onError: (err) => {
				if (previewRequestIdRef.current !== requestId) return;
				setPreview(null);
				setPreviewedPayload(null);
				setError(
					err instanceof Error ? err.message : "Failed to preview import",
				);
			},
		});
	}

	function handleCommit() {
		if (!preview || !previewedPayload) return;
		setError(null);
		commitImport.mutate(previewedPayload, {
			onSuccess: (result) => {
				setCommitResult(result);
			},
			onError: (err) => {
				setError(
					err instanceof Error ? err.message : "Failed to commit import",
				);
			},
		});
	}

	const counts = useMemo(() => {
		if (!preview) return { ready: 0, duplicate: 0, invalid: 0 };
		let ready = 0;
		let duplicate = 0;
		let invalid = 0;
		for (const row of preview.rows) {
			if (row.status === "ready") ready++;
			else if (row.status === "duplicate") duplicate++;
			else invalid++;
		}
		return { ready, duplicate, invalid };
	}, [preview]);

	const selectedAccountLabel =
		accounts.find((a) => a.id === accountId)?.name ?? "Select account";
	const selectedPresetLabel = selectedPresetId
		? (csvMappings.find((m) => m.id === selectedPresetId)?.name ??
			"Load saved preset...")
		: "Load saved preset...";

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
				<DialogHeader>
					<DialogTitle className="flex items-center gap-2">
						<FileSpreadsheet className="size-4" />
						Import Transactions (CSV / OFX)
					</DialogTitle>
					<DialogDescription>
						Upload or paste a bank export file, map columns if needed, preview
						duplicates, and confirm import.
					</DialogDescription>
				</DialogHeader>

				{error && (
					<Alert variant="destructive" data-testid="import-error">
						<AlertCircle className="size-4" />
						<AlertTitle>Import Error</AlertTitle>
						<AlertDescription>{error}</AlertDescription>
					</Alert>
				)}

				{commitResult ? (
					<div className="space-y-4 py-2" data-testid="import-summary">
						<Alert>
							<CheckCircle2 className="size-4 text-emerald-600" />
							<AlertTitle>Import Complete</AlertTitle>
							<AlertDescription>
								Imported {commitResult.importedCount} transaction
								{commitResult.importedCount === 1 ? "" : "s"}, skipped{" "}
								{commitResult.duplicateCount} duplicate
								{commitResult.duplicateCount === 1 ? "" : "s"},{" "}
								{commitResult.invalidCount} invalid.
							</AlertDescription>
						</Alert>
						<DialogFooter>
							<Button type="button" onClick={() => onOpenChange(false)}>
								Done
							</Button>
						</DialogFooter>
					</div>
				) : (
					<div className="space-y-4">
						<div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
							<div className="space-y-1">
								<Label htmlFor="import-account">Target Account</Label>
								<Select
									value={accountId || UNMAPPED_VALUE}
									onValueChange={(val) => {
										if (val && val !== UNMAPPED_VALUE) {
											setAccountId(val);
											invalidatePreview();
										}
									}}
								>
									<SelectTrigger
										id="import-account"
										className="w-full"
										aria-label="Target account"
									>
										<SelectValue>{selectedAccountLabel}</SelectValue>
									</SelectTrigger>
									<SelectContent>
										{openAccounts.map((acc) => (
											<SelectItem key={acc.id} value={acc.id}>
												{acc.name}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</div>

							<div className="space-y-1">
								<Label htmlFor="import-file-type">File Format</Label>
								<Select
									value={fileType}
									onValueChange={(val) => {
										if (val === "csv" || val === "ofx") {
											setFileType(val);
											invalidatePreview();
											if (val === "ofx") {
												setDetectedPreset(null);
											} else if (
												contents.trim() &&
												!hasAnyMappedCsvColumn(columnMap)
											) {
												const headers = extractCsvHeaders(contents);
												if (headers.length > 0) {
													applyDetectedCsvHeaders(headers);
												}
											}
										}
									}}
								>
									<SelectTrigger
										id="import-file-type"
										className="w-full"
										aria-label="File format"
									>
										<SelectValue>
											{fileType === "csv" ? "CSV (.csv)" : "OFX / QFX (.ofx)"}
										</SelectValue>
									</SelectTrigger>
									<SelectContent>
										<SelectItem value="csv">CSV (.csv)</SelectItem>
										<SelectItem value="ofx">OFX / QFX (.ofx)</SelectItem>
									</SelectContent>
								</Select>
							</div>

							<div className="flex flex-col justify-end">
								<div className="flex gap-1">
									<Button
										type="button"
										size="sm"
										variant={inputMode === "file" ? "secondary" : "outline"}
										className="flex-1"
										onClick={() => setInputMode("file")}
									>
										Upload File
									</Button>
									<Button
										type="button"
										size="sm"
										variant={inputMode === "paste" ? "secondary" : "outline"}
										className="flex-1"
										onClick={() => setInputMode("paste")}
									>
										Paste Text
									</Button>
								</div>
							</div>
						</div>

						{inputMode === "file" ? (
							<section
								aria-label="Import file dropzone"
								onDragOver={(e) => {
									e.preventDefault();
									setIsDragging(true);
								}}
								onDragLeave={() => setIsDragging(false)}
								onDrop={(e) => {
									e.preventDefault();
									setIsDragging(false);
									void handleFileSelected(e.dataTransfer.files[0]);
								}}
								className={cn(
									"flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-5 text-center transition-colors",
									isDragging
										? "border-primary bg-primary/5"
										: "border-muted-foreground/25 hover:border-muted-foreground/50",
								)}
							>
								<Upload className="size-6 text-muted-foreground" />
								<p className="text-sm font-medium">
									{fileName
										? `Loaded: ${fileName}`
										: "Drag and drop a .csv, .ofx, or .qfx file here"}
								</p>
								<input
									ref={fileInputRef}
									type="file"
									accept=".csv,.ofx,.qfx"
									aria-label="Choose import file"
									className="sr-only"
									onChange={(e) => void handleFileSelected(e.target.files?.[0])}
								/>
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() => fileInputRef.current?.click()}
								>
									Choose File
								</Button>
							</section>
						) : (
							<div className="space-y-1">
								<Label htmlFor="import-paste-contents">
									Paste CSV or OFX Contents
								</Label>
								<textarea
									id="import-paste-contents"
									rows={5}
									value={contents}
									onChange={(e) => applyContents(e.target.value)}
									placeholder="Date,Payee,Memo,Amount&#10;2026-03-01,Grocery Store,Weekly shop,-54.25"
									className="w-full rounded-lg border border-input bg-transparent p-2.5 font-mono text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
								/>
							</div>
						)}

						{fileType === "csv" && detectedColumns.length > 0 && (
							<div
								className="space-y-3 rounded-lg border bg-muted/30 p-3"
								data-testid="csv-column-mapper"
							>
								<div className="flex flex-wrap items-center justify-between gap-2">
									<div className="space-y-0.5">
										<div className="flex flex-wrap items-center gap-2">
											<p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
												CSV Column Mapping
											</p>
											{detectedPreset && (
												<Badge
													variant="secondary"
													data-testid="csv-detected-preset"
												>
													Detected: {detectedPreset}
												</Badge>
											)}
										</div>
										<p className="text-xs text-muted-foreground">
											Detected columns: {detectedColumns.join(", ")}
										</p>
									</div>

									{csvMappings.length > 0 && (
										<Select
											value={selectedPresetId || NO_PRESET_VALUE}
											onValueChange={handleSelectPreset}
										>
											<SelectTrigger
												className="w-48"
												aria-label="Saved mapping preset"
											>
												<SelectValue>{selectedPresetLabel}</SelectValue>
											</SelectTrigger>
											<SelectContent>
												<SelectItem value={NO_PRESET_VALUE}>
													Custom Mapping
												</SelectItem>
												{csvMappings.map((m) => (
													<SelectItem key={m.id} value={m.id}>
														{m.name}
													</SelectItem>
												))}
											</SelectContent>
										</Select>
									)}
								</div>

								<div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
									<ColumnSelect
										label="Date Column"
										value={columnMap.date}
										columns={detectedColumns}
										onChange={(val) => {
											setColumnMap((prev) => ({ ...prev, date: val }));
											invalidatePreview();
										}}
									/>
									<ColumnSelect
										label="Payee Column"
										value={columnMap.payee ?? ""}
										columns={detectedColumns}
										optional
										onChange={(val) => {
											setColumnMap((prev) => ({
												...prev,
												payee: val || undefined,
											}));
											invalidatePreview();
										}}
									/>
									<ColumnSelect
										label="Original Statement Column"
										value={columnMap.originalStatement ?? ""}
										columns={detectedColumns}
										optional
										onChange={(val) => {
											setColumnMap((prev) => ({
												...prev,
												originalStatement: val || undefined,
											}));
											invalidatePreview();
										}}
									/>
									<ColumnSelect
										label="Memo Column"
										value={columnMap.memo ?? ""}
										columns={detectedColumns}
										optional
										onChange={(val) => {
											setColumnMap((prev) => ({
												...prev,
												memo: val || undefined,
											}));
											invalidatePreview();
										}}
									/>
									<ColumnSelect
										label="Import ID Column"
										value={columnMap.importId ?? ""}
										columns={detectedColumns}
										optional
										onChange={(val) => {
											setColumnMap((prev) => ({
												...prev,
												importId: val || undefined,
											}));
											invalidatePreview();
										}}
									/>
								</div>

								<div className="flex flex-wrap items-center gap-2">
									<span className="text-xs font-medium text-muted-foreground">
										Amount format:
									</span>
									<Button
										type="button"
										size="xs"
										variant={amountMode === "single" ? "secondary" : "outline"}
										onClick={() => {
											setAmountMode("single");
											invalidatePreview();
										}}
									>
										Single Amount Column
									</Button>
									<Button
										type="button"
										size="xs"
										variant={amountMode === "split" ? "secondary" : "outline"}
										onClick={() => {
											setAmountMode("split");
											invalidatePreview();
										}}
									>
										Inflow / Outflow Columns
									</Button>
								</div>

								{amountMode === "single" ? (
									<div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
										<ColumnSelect
											label="Amount Column"
											value={columnMap.amount ?? ""}
											columns={detectedColumns}
											onChange={(val) => {
												setColumnMap((prev) => ({
													...prev,
													amount: val || undefined,
													inflow: undefined,
													outflow: undefined,
												}));
												invalidatePreview();
											}}
										/>
									</div>
								) : (
									<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
										<ColumnSelect
											label="Outflow Column"
											value={columnMap.outflow ?? ""}
											columns={detectedColumns}
											optional
											onChange={(val) => {
												setColumnMap((prev) => ({
													...prev,
													amount: undefined,
													outflow: val || undefined,
												}));
												invalidatePreview();
											}}
										/>
										<ColumnSelect
											label="Inflow Column"
											value={columnMap.inflow ?? ""}
											columns={detectedColumns}
											optional
											onChange={(val) => {
												setColumnMap((prev) => ({
													...prev,
													amount: undefined,
													inflow: val || undefined,
												}));
												invalidatePreview();
											}}
										/>
									</div>
								)}

								<div className="flex items-center gap-2 pt-1">
									<Input
										aria-label="Save mapping preset name"
										placeholder="Save mapping preset name (e.g. Chase Checking)"
										value={presetName}
										onChange={(e) => setPresetName(e.target.value)}
										className="max-w-xs"
									/>
									<Button
										type="button"
										variant="outline"
										size="sm"
										disabled={
											!presetName.trim() ||
											!columnMap.date ||
											createMapping.isPending
										}
										onClick={handleSavePreset}
									>
										<Save className="size-3.5" />
										{createMapping.isPending ? "Saving..." : "Save Preset"}
									</Button>
								</div>
							</div>
						)}

						<div className="flex items-center justify-end gap-2">
							<Button
								type="button"
								variant="secondary"
								disabled={
									isReadingFile ||
									!contents.trim() ||
									!accountId ||
									previewImport.isPending
								}
								onClick={handlePreview}
							>
								{previewImport.isPending ? "Previewing..." : "Preview Import"}
							</Button>
						</div>

						{preview && (
							<div className="space-y-2.5" data-testid="import-preview-results">
								<div className="flex flex-wrap items-center gap-2 text-xs">
									<Badge
										variant="secondary"
										className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
										data-testid="import-ready-count"
									>
										Ready: {counts.ready}
									</Badge>
									<Badge
										variant="secondary"
										className="bg-amber-500/15 text-amber-700 dark:text-amber-300"
										data-testid="import-duplicate-count"
									>
										Duplicate: {counts.duplicate}
									</Badge>
									<Badge
										variant="destructive"
										data-testid="import-invalid-count"
									>
										Invalid: {counts.invalid}
									</Badge>
								</div>

								<div className="max-h-60 overflow-auto rounded-lg border">
									<table className="w-full text-left text-xs">
										<thead className="sticky top-0 bg-muted text-muted-foreground">
											<tr>
												<th className="px-2 py-1.5 font-medium">#</th>
												<th className="px-2 py-1.5 font-medium">Status</th>
												<th className="px-2 py-1.5 font-medium">Date</th>
												<th className="px-2 py-1.5 font-medium">Payee</th>
												<th className="px-2 py-1.5 font-medium">Memo</th>
												<th className="px-2 py-1.5 text-right font-medium">
													Amount
												</th>
												<th className="px-2 py-1.5 font-medium">Notes</th>
											</tr>
										</thead>
										<tbody className="divide-y">
											{preview.rows.length === 0 ? (
												<tr>
													<td
														colSpan={7}
														className="px-3 py-4 text-center text-muted-foreground"
													>
														No transactions found in file.
													</td>
												</tr>
											) : (
												preview.rows.map((row) => (
													<tr key={row.rowNumber}>
														<td className="px-2 py-1.5 font-mono text-muted-foreground">
															{row.rowNumber}
														</td>
														<td className="px-2 py-1.5">
															{row.status === "ready" && (
																<Badge
																	variant="secondary"
																	className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
																>
																	Ready
																</Badge>
															)}
															{row.status === "duplicate" && (
																<Badge
																	variant="secondary"
																	className="bg-amber-500/15 text-amber-700 dark:text-amber-300"
																>
																	Duplicate
																</Badge>
															)}
															{row.status === "invalid" && (
																<Badge variant="destructive">Invalid</Badge>
															)}
														</td>
														<td className="px-2 py-1.5 font-mono">
															{row.date ?? "—"}
														</td>
														<td className="px-2 py-1.5">
															{row.payeeName ?? "—"}
														</td>
														<td className="px-2 py-1.5 text-muted-foreground">
															{row.memo ?? "—"}
														</td>
														<td className="px-2 py-1.5 text-right font-mono">
															{row.amount !== null
																? formatCurrency(row.amount, currency)
																: "—"}
														</td>
														<td className="px-2 py-1.5 text-destructive">
															{row.error ?? ""}
														</td>
													</tr>
												))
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
								Cancel
							</Button>
							<Button
								type="button"
								disabled={
									isReadingFile ||
									!preview ||
									!previewedPayload ||
									counts.ready === 0 ||
									commitImport.isPending ||
									previewImport.isPending
								}
								onClick={handleCommit}
							>
								{commitImport.isPending
									? "Importing..."
									: `Confirm Import (${counts.ready})`}
							</Button>
						</DialogFooter>
					</div>
				)}
			</DialogContent>
		</Dialog>
	);
}

interface ColumnSelectProps {
	label: string;
	value: string;
	columns: string[];
	optional?: boolean;
	onChange: (value: string) => void;
}

function ColumnSelect({
	label,
	value,
	columns,
	optional = false,
	onChange,
}: ColumnSelectProps) {
	return (
		<div className="space-y-1">
			<Label className="text-xs">{label}</Label>
			<Select
				value={value || UNMAPPED_VALUE}
				onValueChange={(val) =>
					onChange(!val || val === UNMAPPED_VALUE ? "" : val)
				}
			>
				<SelectTrigger className="w-full" aria-label={label}>
					<SelectValue>
						{value || (optional ? "Not mapped" : "Select column")}
					</SelectValue>
				</SelectTrigger>
				<SelectContent>
					{optional && (
						<SelectItem value={UNMAPPED_VALUE}>Not mapped</SelectItem>
					)}
					{columns.map((col) => (
						<SelectItem key={col} value={col}>
							{col}
						</SelectItem>
					))}
				</SelectContent>
			</Select>
		</div>
	);
}

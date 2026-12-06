import {
	AlertCircle,
	CheckCircle2,
	Pencil,
	Plus,
	Trash2,
	Upload,
} from "lucide-react";
import { useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Skeleton } from "@/components/ui/skeleton";
import {
	ACCOUNT_BALANCE_SNAPSHOT_SOURCE_LABELS,
	isValidDay,
} from "@/lib/contracts/common";
import type {
	AccountBalanceSnapshotDto,
	AccountSummary,
	ImportAccountBalanceSnapshotsCsvResult,
} from "@/lib/contracts/ledger";
import { formatMinorForInput } from "@/lib/currency";
import { useFormatAmount } from "@/lib/hide-amounts";
import {
	useAccountBalanceSnapshots,
	useDeleteAccountBalanceSnapshot,
	useImportAccountBalanceSnapshotsCsv,
	useUpsertAccountBalanceSnapshot,
} from "@/lib/hooks/use-account-balance-snapshots";
import { evaluateMinorExpression } from "@/lib/math-expression";
import { cn } from "@/lib/utils";
import { getTodayDay } from "./register-constants";

interface AccountBalanceHistoryProps {
	budgetId: string;
	account: AccountSummary;
	currency: string;
	readOnly: boolean;
}

export function AccountBalanceHistory({
	budgetId,
	account,
	currency,
	readOnly,
}: AccountBalanceHistoryProps) {
	const {
		data: snapshots = [],
		isLoading,
		isError,
		error: loadError,
	} = useAccountBalanceSnapshots(budgetId, account.id);

	const upsertSnapshot = useUpsertAccountBalanceSnapshot(budgetId, account.id);
	const deleteSnapshot = useDeleteAccountBalanceSnapshot(budgetId, account.id);
	const importCsv = useImportAccountBalanceSnapshotsCsv(budgetId, account.id);

	const [showForm, setShowForm] = useState(false);
	const [editingSnapshotId, setEditingSnapshotId] = useState<string | null>(
		null,
	);
	const [dateInput, setDateInput] = useState(getTodayDay);
	const [balanceInput, setBalanceInput] = useState("");
	const [formError, setFormError] = useState<string | null>(null);
	const [rowError, setRowError] = useState<string | null>(null);

	const [importOpen, setImportOpen] = useState(false);
	const [csvContents, setCsvContents] = useState("");
	const [csvFileName, setCsvFileName] = useState<string | null>(null);
	const [importError, setImportError] = useState<string | null>(null);
	const [importResult, setImportResult] =
		useState<ImportAccountBalanceSnapshotsCsvResult | null>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);
	const formatAmount = useFormatAmount();
	if (readOnly) {
		if (showForm) {
			setShowForm(false);
			setEditingSnapshotId(null);
			setBalanceInput("");
		}
		if (importOpen) setImportOpen(false);
	}

	function openAddForm() {
		setEditingSnapshotId(null);
		setDateInput(getTodayDay());
		setBalanceInput("");
		setFormError(null);
		setShowForm(true);
	}

	function openEditForm(snapshot: AccountBalanceSnapshotDto) {
		setEditingSnapshotId(snapshot.id);
		setDateInput(snapshot.date);
		setBalanceInput(formatMinorForInput(snapshot.balance, currency));
		setFormError(null);
		setShowForm(true);
	}

	function closeForm() {
		setShowForm(false);
		setEditingSnapshotId(null);
		setFormError(null);
	}

	function handleSaveSnapshot(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (readOnly) return;
		const trimmedDate = dateInput.trim();
		if (!isValidDay(trimmedDate)) {
			setFormError("Please enter a valid date (YYYY-MM-DD).");
			return;
		}
		const minorBalance = evaluateMinorExpression(balanceInput.trim(), currency);
		if (minorBalance === null) {
			setFormError("Please enter a valid numeric balance.");
			return;
		}
		setFormError(null);
		upsertSnapshot.mutate(
			{
				date: trimmedDate,
				balance: minorBalance,
				source: "manual",
			},
			{
				onSuccess: () => {
					closeForm();
				},
				onError: (err) => {
					setFormError(
						err instanceof Error
							? err.message
							: "Failed to save balance snapshot",
					);
				},
			},
		);
	}

	function handleDeleteSnapshot(snapshot: AccountBalanceSnapshotDto) {
		if (readOnly) return;
		setRowError(null);
		deleteSnapshot.mutate(snapshot.id, {
			onError: (err) => {
				setRowError(
					err instanceof Error
						? err.message
						: "Failed to delete balance snapshot",
				);
			},
		});
	}

	function handleOpenImport() {
		setCsvContents("");
		setCsvFileName(null);
		setImportError(null);
		setImportResult(null);
		setImportOpen(true);
	}

	async function handleFileSelected(
		event: React.ChangeEvent<HTMLInputElement>,
	) {
		const file = event.target.files?.[0];
		if (!file) return;
		setCsvFileName(file.name);
		setImportError(null);
		setImportResult(null);
		try {
			const text = await file.text();
			setCsvContents(text);
		} catch {
			setImportError("Failed to read CSV file.");
		}
	}

	function handleImportSubmit(event: React.FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (readOnly) return;
		const trimmed = csvContents.trim();
		if (!trimmed) {
			setImportError("Provide Balance History CSV content (date,balance).");
			return;
		}
		setImportError(null);
		setImportResult(null);
		importCsv.mutate(
			{ contents: csvContents },
			{
				onSuccess: (result) => {
					setImportResult(result);
					setCsvContents("");
					setCsvFileName(null);
				},
				onError: (err) => {
					setImportError(
						err instanceof Error
							? err.message
							: "Failed to import Balance History CSV",
					);
				},
			},
		);
	}

	return (
		<div className="flex flex-col gap-4" data-testid="account-balance-history">
			<div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 shadow-xs">
				<div className="space-y-0.5">
					<h2 className="text-base font-semibold">Balance History</h2>
					<p className="text-xs text-muted-foreground">
						Record dated Account Balance Snapshots for {account.name} without
						creating ledger transactions.
					</p>
				</div>
				{!readOnly && (
					<div className="flex flex-wrap items-center gap-2">
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={handleOpenImport}
						>
							<Upload className="size-3.5" />
							Import CSV
						</Button>
						<Button type="button" size="sm" onClick={openAddForm}>
							<Plus className="size-3.5" />
							Add Snapshot
						</Button>
					</div>
				)}
			</div>

			{!readOnly && showForm && (
				<form
					onSubmit={handleSaveSnapshot}
					className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-xs"
					data-testid="snapshot-form"
				>
					<div className="flex items-center justify-between">
						<h3 className="text-sm font-semibold">
							{editingSnapshotId
								? "Edit Balance Snapshot"
								: "Add Balance Snapshot"}
						</h3>
						<span className="text-xs text-muted-foreground">
							Existing snapshots on the same date will be updated.
						</span>
					</div>
					<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
						<div className="space-y-1.5">
							<Label htmlFor="snapshot-date">Date</Label>
							<Input
								id="snapshot-date"
								type="date"
								value={dateInput}
								onChange={(event) => {
									setDateInput(event.target.value);
									setFormError(null);
								}}
								disabled={
									upsertSnapshot.isPending || editingSnapshotId !== null
								}
								required
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="snapshot-balance">Balance ({currency})</Label>
							<Input
								id="snapshot-balance"
								type="text"
								inputMode="decimal"
								placeholder="0.00"
								value={balanceInput}
								onChange={(event) => {
									setBalanceInput(event.target.value);
									setFormError(null);
								}}
								disabled={upsertSnapshot.isPending}
								required
							/>
						</div>
					</div>
					{formError && (
						<Alert variant="destructive">
							<AlertCircle className="size-4" />
							<AlertDescription>{formError}</AlertDescription>
						</Alert>
					)}
					<div className="flex justify-end gap-2">
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={closeForm}
							disabled={upsertSnapshot.isPending}
						>
							Cancel
						</Button>
						<Button type="submit" size="sm" disabled={upsertSnapshot.isPending}>
							{upsertSnapshot.isPending
								? "Saving..."
								: editingSnapshotId
									? "Update Snapshot"
									: "Save Snapshot"}
						</Button>
					</div>
				</form>
			)}

			{(rowError || isError) && (
				<Alert variant="destructive" data-testid="balance-history-error">
					<AlertCircle className="size-4" />
					<AlertDescription>
						{rowError ??
							(loadError instanceof Error
								? loadError.message
								: "Failed to load balance snapshots")}
					</AlertDescription>
				</Alert>
			)}

			<div className="overflow-x-auto rounded-xl border bg-card shadow-xs">
				<table className="w-full text-left text-sm">
					<thead className="border-b bg-muted/40 text-xs font-medium text-muted-foreground">
						<tr>
							<th className="px-4 py-2.5">Date</th>
							<th className="px-4 py-2.5 text-right">Balance</th>
							<th className="px-4 py-2.5">Source</th>
							{!readOnly && (
								<th className="w-24 px-4 py-2.5 text-right">Actions</th>
							)}
						</tr>
					</thead>
					<tbody className="divide-y">
						{isLoading ? (
							<tr>
								<td colSpan={readOnly ? 3 : 4} className="p-4">
									<div className="space-y-2">
										<Skeleton className="h-8 w-full" />
										<Skeleton className="h-8 w-full" />
									</div>
								</td>
							</tr>
						) : snapshots.length === 0 ? (
							<tr>
								<td
									colSpan={readOnly ? 3 : 4}
									className="px-4 py-10 text-center text-sm text-muted-foreground"
								>
									No balance snapshots yet.
									{!readOnly
										? " Add a snapshot or import a date,balance CSV to track balance history."
										: ""}
								</td>
							</tr>
						) : (
							snapshots.map((snapshot) => (
								<tr
									key={snapshot.id}
									data-testid={`snapshot-row-${snapshot.date}`}
									className="transition-colors hover:bg-muted/30"
								>
									<td className="px-4 py-2.5 font-mono text-xs">
										{snapshot.date}
									</td>
									<td
										className={cn(
											"px-4 py-2.5 text-right font-mono font-medium",
											snapshot.balance < 0
												? "text-destructive"
												: "text-foreground",
										)}
									>
										{formatAmount(snapshot.balance, currency)}
									</td>
									<td className="px-4 py-2.5">
										<Badge variant="outline">
											{ACCOUNT_BALANCE_SNAPSHOT_SOURCE_LABELS[snapshot.source]}
										</Badge>
									</td>
									{!readOnly && (
										<td className="px-4 py-2.5 text-right">
											<div className="inline-flex items-center gap-1">
												<Button
													type="button"
													variant="ghost"
													size="icon-xs"
													aria-label={`Edit snapshot ${snapshot.date}`}
													onClick={() => openEditForm(snapshot)}
												>
													<Pencil className="size-3.5" />
												</Button>
												<Button
													type="button"
													variant="ghost"
													size="icon-xs"
													aria-label={`Delete snapshot ${snapshot.date}`}
													disabled={deleteSnapshot.isPending}
													onClick={() => handleDeleteSnapshot(snapshot)}
												>
													<Trash2 className="size-3.5 text-destructive" />
												</Button>
											</div>
										</td>
									)}
								</tr>
							))
						)}
					</tbody>
				</table>
			</div>

			{!readOnly && (
				<Dialog open={importOpen} onOpenChange={setImportOpen}>
					<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
						<DialogHeader>
							<DialogTitle>Import Balance History CSV</DialogTitle>
							<DialogDescription>
								Upload or paste a CSV with <code>date,balance</code> columns for{" "}
								{account.name}. Existing dates will be updated.
							</DialogDescription>
						</DialogHeader>

						<form onSubmit={handleImportSubmit} className="space-y-4">
							<div className="space-y-1.5">
								<Label htmlFor="balance-history-csv-file">
									CSV File (optional)
								</Label>
								<Input
									ref={fileInputRef}
									id="balance-history-csv-file"
									type="file"
									accept=".csv,text/csv"
									onChange={(event) => void handleFileSelected(event)}
									disabled={importCsv.isPending}
								/>
								{csvFileName && (
									<p className="text-xs text-muted-foreground">
										Loaded file: {csvFileName}
									</p>
								)}
							</div>

							<div className="space-y-1.5">
								<Label htmlFor="balance-history-csv-text">
									CSV Content (date,balance)
								</Label>
								<textarea
									id="balance-history-csv-text"
									rows={6}
									value={csvContents}
									onChange={(event) => {
										setCsvContents(event.target.value);
										setImportError(null);
									}}
									disabled={importCsv.isPending}
									placeholder={
										"date,balance\n2026-01-31,450000.00\n2026-02-28,455000.00"
									}
									className="w-full rounded-lg border border-input bg-background px-3 py-2 font-mono text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
								/>
							</div>

							{importError && (
								<Alert variant="destructive">
									<AlertCircle className="size-4" />
									<AlertDescription>{importError}</AlertDescription>
								</Alert>
							)}

							{importResult && (
								<Alert data-testid="balance-history-import-success">
									<CheckCircle2 className="size-4 text-emerald-600" />
									<AlertDescription>
										Imported {importResult.importedCount} snapshot
										{importResult.importedCount === 1 ? "" : "s"} (
										{importResult.createdCount} added,{" "}
										{importResult.updatedCount} updated).
									</AlertDescription>
								</Alert>
							)}

							<DialogFooter>
								<Button
									type="button"
									variant="outline"
									onClick={() => setImportOpen(false)}
								>
									Close
								</Button>
								<Button type="submit" disabled={importCsv.isPending}>
									{importCsv.isPending ? "Importing..." : "Import Snapshots"}
								</Button>
							</DialogFooter>
						</form>
					</DialogContent>
				</Dialog>
			)}
		</div>
	);
}

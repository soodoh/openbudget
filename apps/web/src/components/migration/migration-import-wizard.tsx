import { AlertTriangle, Check, FileText, Upload, X } from "lucide-react";
import { useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	ACCOUNT_TYPE_LABELS,
	CATEGORY_GROUP_KIND_LABELS,
} from "@/lib/contracts/common";
import {
	MIGRATION_SOURCES,
	type MigrationNamedFile,
	type MigrationPreview,
	type MigrationPreviewCounts,
	type MigrationSourceId,
} from "@/lib/contracts/migration";
import { formatCurrency } from "@/lib/currency";
import {
	useCommitMigrationImport,
	useMigrationPreview,
} from "@/lib/hooks/use-migration-import";
import { cn } from "@/lib/utils";

const COUNT_LABELS: Array<[keyof MigrationPreviewCounts, string]> = [
	["accounts", "Accounts"],
	["budgetAccounts", "Budget Accounts"],
	["trackingAccounts", "Tracking Accounts"],
	["closedAccounts", "Closed accounts"],
	["categoryGroups", "Category Groups"],
	["categories", "Categories"],
	["payees", "Payees"],
	["tags", "Tags"],
	["transactions", "Transactions"],
	["splits", "Split lines"],
	["transfers", "Transfers"],
	["assignedMonths", "Months with Assigned"],
	["targets", "Targets"],
	["targetSnoozes", "Target Snoozes"],
	["scheduledTransactions", "Scheduled Transactions"],
	["balanceSnapshots", "Account Balance Snapshots"],
];

interface LoadedMonarchFile extends MigrationNamedFile {
	id: string;
}

function formatDayDistance(days: number): string {
	if (days === 0) return "Same day";
	return days === 1 ? "1 day apart" : `${days} days apart`;
}

/**
 * The **Migration Import** wizard: choose a source, upload its file(s), check
 * the preview, then create a new Budget atomically. `onCommitted` receives the
 * new Budget's id.
 */
export function MigrationImportWizard({
	onCommitted,
}: {
	onCommitted: (budgetId: string) => void;
}) {
	const [source, setSource] = useState<MigrationSourceId>("openbudget_json");
	const [upload, setUpload] = useState<{
		fileName: string;
		contents: string;
	} | null>(null);
	const [monarchFiles, setMonarchFiles] = useState<LoadedMonarchFile[]>([]);
	const [name, setName] = useState("");
	const preview = useMigrationPreview();
	const commit = useCommitMigrationImport();
	const fileInputRef = useRef<HTMLInputElement>(null);
	const monarchFileInputRef = useRef<HTMLInputElement>(null);
	const nextFileIdRef = useRef(1);

	function selectSource(nextSource: MigrationSourceId) {
		setSource(nextSource);
		setUpload(null);
		setMonarchFiles([]);
		setName("");
		preview.reset();
		commit.reset();
		if (fileInputRef.current) fileInputRef.current.value = "";
		if (monarchFileInputRef.current) monarchFileInputRef.current.value = "";
	}

	async function chooseBackupFile(file: File | undefined) {
		if (!file) return;
		const contents = await file.text();
		setUpload({ fileName: file.name, contents });
		commit.reset();
		preview.mutate(
			{ source: "openbudget_json", contents },
			{ onSuccess: (result) => setName(result.budget?.name ?? "") },
		);
	}

	async function addMonarchFiles(fileList: FileList | null) {
		if (!fileList || fileList.length === 0) return;
		const loaded: LoadedMonarchFile[] = await Promise.all(
			Array.from(fileList).map(async (file) => ({
				id: `monarch-file-${nextFileIdRef.current++}`,
				fileName: file.name,
				contents: await file.text(),
			})),
		);
		setMonarchFiles((prev) => [...prev, ...loaded]);
		preview.reset();
		commit.reset();
		if (monarchFileInputRef.current) monarchFileInputRef.current.value = "";
	}

	function removeMonarchFile(id: string) {
		setMonarchFiles((prev) => prev.filter((file) => file.id !== id));
		preview.reset();
		commit.reset();
	}

	function monarchTransactionsPayload(): MigrationNamedFile[] {
		return monarchFiles.map(({ fileName, contents }) => ({
			fileName,
			contents,
		}));
	}

	function previewMonarch() {
		if (monarchFiles.length === 0) return;
		commit.reset();
		preview.mutate(
			{
				source: "monarch",
				bundle: { transactionsFiles: monarchTransactionsPayload() },
			},
			{ onSuccess: (result) => setName(result.budget?.name ?? "") },
		);
	}

	function backFromPreview() {
		if (source === "openbudget_json") {
			setUpload(null);
			setName("");
			if (fileInputRef.current) fileInputRef.current.value = "";
		}
		preview.reset();
		commit.reset();
	}

	function submit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!name.trim()) return;
		if (source === "openbudget_json") {
			if (!upload) return;
			commit.mutate(
				{
					source: "openbudget_json",
					contents: upload.contents,
					name: name.trim(),
				},
				{ onSuccess: (created) => onCommitted(created.id) },
			);
			return;
		}
		if (source === "monarch") {
			if (monarchFiles.length === 0) return;
			commit.mutate(
				{
					source: "monarch",
					bundle: { transactionsFiles: monarchTransactionsPayload() },
					name: name.trim(),
				},
				{ onSuccess: (created) => onCommitted(created.id) },
			);
		}
	}

	const result = preview.data;
	const hasStagedUpload =
		source === "monarch" ? monarchFiles.length > 0 : upload !== null;
	if (hasStagedUpload && result)
		return (
			<MigrationPreviewStep
				preview={result}
				fileNames={
					source === "monarch"
						? monarchFiles.map((file) => file.fileName)
						: upload
							? [upload.fileName]
							: []
				}
				name={name}
				onNameChange={setName}
				onSubmit={submit}
				onBack={backFromPreview}
				committing={commit.isPending}
				commitError={commit.error?.message ?? null}
			/>
		);

	return (
		<div className="space-y-6">
			<fieldset className="space-y-3">
				<legend className="mb-3 text-sm font-medium">Import from</legend>
				<div className="grid gap-3 sm:grid-cols-3">
					{MIGRATION_SOURCES.map((option) => {
						const available = option.status === "available";
						return (
							<label
								key={option.id}
								className={cn(
									"flex cursor-pointer flex-col gap-1 rounded-lg border p-4 text-sm",
									source === option.id && "border-primary bg-primary/5",
									!available && "cursor-not-allowed opacity-60",
								)}
							>
								<span className="flex items-center justify-between gap-2 font-medium">
									<span className="flex items-center gap-2">
										<input
											type="radio"
											name="migration-source"
											value={option.id}
											checked={source === option.id}
											disabled={!available}
											onChange={() => selectSource(option.id)}
											aria-label={option.label}
											aria-describedby={`migration-source-${option.id}`}
										/>
										{option.label}
									</span>
									{!available && <Badge variant="secondary">Coming soon</Badge>}
								</span>
								<span
									id={`migration-source-${option.id}`}
									className="text-muted-foreground"
								>
									{!available && "Coming soon. "}
									{option.description}
								</span>
							</label>
						);
					})}
				</div>
			</fieldset>
			{source === "monarch" ? (
				<div className="space-y-4">
					<section className="flex flex-col items-center gap-2 rounded-lg border-2 border-dashed p-6 text-center">
						<Upload className="size-6 text-muted-foreground" />
						<p className="text-sm font-medium">
							{preview.isPending
								? "Staging Monarch Money CSV bundle…"
								: "Upload one or more Monarch Transactions CSV files"}
						</p>
						<p className="text-muted-foreground text-xs">
							Overlapping date-range exports are merged and deduplicated
							automatically.
						</p>
						<input
							ref={monarchFileInputRef}
							type="file"
							accept=".csv,text/csv"
							multiple
							aria-label="Choose Monarch Transactions CSV files"
							className="sr-only"
							onChange={(event) => void addMonarchFiles(event.target.files)}
						/>
						<Button
							type="button"
							variant="outline"
							size="sm"
							disabled={preview.isPending}
							onClick={() => monarchFileInputRef.current?.click()}
						>
							Add Transactions CSVs
						</Button>
					</section>
					{monarchFiles.length > 0 && (
						<Card>
							<CardHeader>
								<CardTitle className="text-sm">
									Transactions CSVs ({monarchFiles.length})
								</CardTitle>
							</CardHeader>
							<CardContent className="space-y-3">
								<ul
									className="divide-y text-sm"
									aria-label="Loaded Transactions CSV files"
								>
									{(() => {
										const totalsByName = new Map<string, number>();
										for (const file of monarchFiles) {
											totalsByName.set(
												file.fileName,
												(totalsByName.get(file.fileName) ?? 0) + 1,
											);
										}
										const seenByName = new Map<string, number>();
										return monarchFiles.map((file) => {
											const occurrence =
												(seenByName.get(file.fileName) ?? 0) + 1;
											seenByName.set(file.fileName, occurrence);
											const hasDuplicateName =
												(totalsByName.get(file.fileName) ?? 0) > 1;
											const removeLabel = hasDuplicateName
												? `Remove ${file.fileName} (${occurrence})`
												: `Remove ${file.fileName}`;
											return (
												<li
													key={file.id}
													className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
												>
													<span className="flex items-center gap-2">
														<FileText className="size-4 text-muted-foreground" />
														{file.fileName}
														{hasDuplicateName && (
															<span className="text-muted-foreground text-xs">
																({occurrence})
															</span>
														)}
													</span>
													<Button
														type="button"
														variant="ghost"
														size="sm"
														aria-label={removeLabel}
														disabled={preview.isPending}
														onClick={() => removeMonarchFile(file.id)}
													>
														<X className="size-4" />
														<span className="sr-only">Remove</span>
													</Button>
												</li>
											);
										});
									})()}
								</ul>
								<div className="flex justify-end">
									<Button
										type="button"
										disabled={preview.isPending}
										onClick={previewMonarch}
									>
										{preview.isPending ? "Previewing…" : "Preview Import"}
									</Button>
								</div>
							</CardContent>
						</Card>
					)}
				</div>
			) : (
				<section className="flex flex-col items-center gap-2 rounded-lg border-2 border-dashed p-6 text-center">
					<Upload className="size-6 text-muted-foreground" />
					<p className="text-sm font-medium">
						{preview.isPending
							? `Reading ${upload?.fileName ?? "file"}…`
							: "Choose the Budget Backup's .json file"}
					</p>
					<input
						ref={fileInputRef}
						type="file"
						accept=".json,application/json"
						aria-label="Choose backup file"
						className="sr-only"
						onChange={(event) => void chooseBackupFile(event.target.files?.[0])}
					/>
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={preview.isPending}
						onClick={() => fileInputRef.current?.click()}
					>
						Choose File
					</Button>
				</section>
			)}
			{preview.error && (
				<p role="alert" className="text-destructive">
					{preview.error.message}
				</p>
			)}
		</div>
	);
}

function MigrationPreviewStep({
	preview,
	fileNames,
	name,
	onNameChange,
	onSubmit,
	onBack,
	committing,
	commitError,
}: {
	preview: MigrationPreview;
	fileNames: string[];
	name: string;
	onNameChange: (name: string) => void;
	onSubmit: (event: React.SubmitEvent<HTMLFormElement>) => void;
	onBack: () => void;
	committing: boolean;
	commitError: string | null;
}) {
	const currency = preview.budget?.currency ?? "USD";
	const isMonarch = preview.source === "monarch";
	const transferPairing = preview.transferPairing;
	const hasTransfers =
		transferPairing !== null &&
		(transferPairing.paired.length > 0 || transferPairing.unpaired.length > 0);

	return (
		<form className="space-y-6" onSubmit={onSubmit}>
			<p className="text-sm text-muted-foreground">
				{fileNames.length === 1 ? "File" : "Files"}: {fileNames.join(", ")}
			</p>
			{preview.errors.length > 0 && (
				<Alert variant="destructive">
					<AlertTriangle />
					<AlertTitle>This file can't be imported</AlertTitle>
					<AlertDescription>
						<ul className="list-disc pl-4">
							{preview.errors.map((error, index) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: messages can repeat
								<li key={index}>{error}</li>
							))}
						</ul>
					</AlertDescription>
				</Alert>
			)}
			{preview.budget && (
				<>
					<div className="space-y-2">
						<Label htmlFor="migration-budget-name">Budget Name</Label>
						<Input
							id="migration-budget-name"
							value={name}
							onChange={(event) => onNameChange(event.target.value)}
							required
						/>
					</div>
					{preview.sourceFormat && (
						<p className="text-muted-foreground text-sm">
							File format:{" "}
							<Badge variant="secondary">{preview.sourceFormat}</Badge>
						</p>
					)}
					<Card>
						<CardHeader>
							<CardTitle>Budget Mode</CardTitle>
							<CardDescription>{preview.modeSummary}</CardDescription>
						</CardHeader>
					</Card>
				</>
			)}
			{preview.warnings.length > 0 && (
				<Alert>
					<AlertTriangle />
					<AlertTitle>Warnings</AlertTitle>
					<AlertDescription>
						<ul className="list-disc pl-4">
							{preview.warnings.map((warning) => (
								<li key={`${warning.code}:${warning.message}`}>
									{warning.message}
								</li>
							))}
						</ul>
					</AlertDescription>
				</Alert>
			)}
			{preview.counts && (
				<Card>
					<CardHeader>
						<CardTitle>
							{isMonarch ? "What will be imported" : "What will be restored"}
						</CardTitle>
					</CardHeader>
					<CardContent>
						<table className="w-full text-sm" aria-label="Import counts">
							<tbody>
								{COUNT_LABELS.map(([key, label]) => (
									<tr key={key} className="border-b last:border-0">
										<th scope="row" className="py-1 text-left font-normal">
											{label}
										</th>
										<td className="py-1 text-right tabular-nums">
											{preview.counts?.[key]}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</CardContent>
				</Card>
			)}
			{preview.accounts.length > 0 && (
				<Card>
					<CardHeader>
						<CardTitle>Account balances</CardTitle>
					</CardHeader>
					<CardContent>
						<table className="w-full text-sm" aria-label="Account balances">
							<thead>
								<tr className="border-b text-left text-muted-foreground">
									<th className="py-1 font-normal">Account</th>
									<th className="py-1 font-normal">Type</th>
									<th className="py-1 text-right font-normal">Transactions</th>
									<th className="py-1 text-right font-normal">Balance</th>
									<th className="py-1 text-right font-normal">Check</th>
								</tr>
							</thead>
							<tbody>
								{preview.accounts.map((account, index) => (
									// biome-ignore lint/suspicious/noArrayIndexKey: names can repeat
									<tr key={index} className="border-b last:border-0">
										<td className="py-1">
											{account.name}
											{account.closed && (
												<Badge variant="secondary" className="ml-2">
													Closed
												</Badge>
											)}
										</td>
										<td className="py-1">
											{ACCOUNT_TYPE_LABELS[account.type]}
										</td>
										<td className="py-1 text-right tabular-nums">
											{account.transactionCount}
										</td>
										<td className="py-1 text-right tabular-nums">
											{formatCurrency(account.balance, currency)}
										</td>
										<td className="py-1 text-right">
											{account.matches ? (
												<span className="inline-flex items-center gap-1">
													<Check className="size-4" /> Matches
												</span>
											) : (
												<span className="text-destructive">
													Source shows{" "}
													{formatCurrency(account.sourceBalance ?? 0, currency)}
												</span>
											)}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</CardContent>
				</Card>
			)}
			{preview.categoryGroups.length > 0 && (
				<Card>
					<CardHeader>
						<CardTitle>Category Groups &amp; Categories</CardTitle>
					</CardHeader>
					<CardContent className="space-y-4">
						{preview.categoryGroups.map((group, groupIndex) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: names can repeat
							<div key={groupIndex} className="space-y-2">
								<div className="flex items-center gap-2 text-sm font-medium">
									<span>{group.name}</span>
									<Badge variant="secondary">
										{CATEGORY_GROUP_KIND_LABELS[group.kind]}
									</Badge>
								</div>
								<div className="flex flex-wrap gap-1.5">
									{group.categories.map((cat, categoryIndex) => (
										// biome-ignore lint/suspicious/noArrayIndexKey: names can repeat
										<Badge key={categoryIndex} variant="outline">
											{cat.name}
										</Badge>
									))}
								</div>
							</div>
						))}
					</CardContent>
				</Card>
			)}
			{preview.tags.length > 0 && (
				<Card>
					<CardHeader>
						<CardTitle>Tags</CardTitle>
					</CardHeader>
					<CardContent className="flex flex-wrap gap-1.5">
						{preview.tags.map((tagItem) => (
							<Badge key={tagItem.name} variant="secondary">
								{tagItem.name}
							</Badge>
						))}
					</CardContent>
				</Card>
			)}
			{preview.memberAttribution.length > 0 && (
				<Card>
					<CardHeader>
						<CardTitle>Member Attribution</CardTitle>
						<CardDescription>
							Monarch Owner labels mapped for the new Budget.
						</CardDescription>
					</CardHeader>
					<CardContent>
						<table className="w-full text-sm" aria-label="Member Attribution">
							<thead>
								<tr className="border-b text-left text-muted-foreground">
									<th className="py-1 font-normal">Source Owner</th>
									<th className="py-1 text-right font-normal">Rows</th>
									<th className="py-1 text-right font-normal">Maps To</th>
								</tr>
							</thead>
							<tbody>
								{preview.memberAttribution.map((entry) => (
									<tr
										key={entry.sourceOwner ?? "__unassigned"}
										className="border-b last:border-0"
									>
										<td className="py-1">{entry.label}</td>
										<td className="py-1 text-right tabular-nums">
											{entry.rowCount}
										</td>
										<td className="py-1 text-right">{entry.mappedTo}</td>
									</tr>
								))}
							</tbody>
						</table>
					</CardContent>
				</Card>
			)}
			{hasTransfers && transferPairing && (
				<Card>
					<CardHeader>
						<CardTitle>Transfer Pairing</CardTitle>
						<CardDescription>
							Reciprocal Transfer and Credit Card Payment rows paired within ±3
							days.
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-4">
						{transferPairing.paired.length > 0 && (
							<div className="space-y-2">
								<h4 className="text-sm font-medium">
									Paired transfers ({transferPairing.paired.length})
								</h4>
								<table className="w-full text-sm" aria-label="Paired transfers">
									<thead>
										<tr className="border-b text-left text-muted-foreground">
											<th className="py-1 font-normal">From</th>
											<th className="py-1 font-normal">To</th>
											<th className="py-1 font-normal">Dates</th>
											<th className="py-1 text-right font-normal">Amount</th>
											<th className="py-1 text-right font-normal">Timing</th>
										</tr>
									</thead>
									<tbody>
										{transferPairing.paired.map((pair, index) => (
											// biome-ignore lint/suspicious/noArrayIndexKey: identical transfers can repeat
											<tr key={index} className="border-b last:border-0">
												<td className="py-1">{pair.fromAccount}</td>
												<td className="py-1">{pair.toAccount}</td>
												<td className="py-1 tabular-nums">
													{pair.outflowDate === pair.inflowDate
														? pair.outflowDate
														: `${pair.outflowDate} → ${pair.inflowDate}`}
												</td>
												<td className="py-1 text-right tabular-nums">
													{formatCurrency(pair.amount, currency)}
												</td>
												<td className="py-1 text-right">
													{formatDayDistance(pair.dayDistance)}
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						)}
						{transferPairing.unpaired.length > 0 && (
							<div className="space-y-2">
								<h4 className="text-sm font-medium">
									Unpaired transfers ({transferPairing.unpaired.length})
								</h4>
								<table
									className="w-full text-sm"
									aria-label="Unpaired transfers"
								>
									<thead>
										<tr className="border-b text-left text-muted-foreground">
											<th className="py-1 font-normal">Account</th>
											<th className="py-1 font-normal">Date</th>
											<th className="py-1 font-normal">Category</th>
											<th className="py-1 font-normal">Payee</th>
											<th className="py-1 text-right font-normal">Amount</th>
										</tr>
									</thead>
									<tbody>
										{transferPairing.unpaired.map((row, index) => (
											// biome-ignore lint/suspicious/noArrayIndexKey: identical rows can repeat
											<tr key={index} className="border-b last:border-0">
												<td className="py-1">{row.account}</td>
												<td className="py-1 tabular-nums">{row.date}</td>
												<td className="py-1">{row.categoryLabel}</td>
												<td className="py-1">{row.payee ?? "—"}</td>
												<td className="py-1 text-right tabular-nums">
													{formatCurrency(row.amount, currency)}
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						)}
					</CardContent>
				</Card>
			)}
			{commitError && (
				<p role="alert" className="text-destructive">
					{commitError}
				</p>
			)}
			<div className="flex flex-wrap justify-end gap-2">
				<Button type="button" variant="outline" onClick={onBack}>
					{isMonarch ? "Back to files" : "Choose another file"}
				</Button>
				<Button
					type="submit"
					disabled={!preview.canCommit || !name.trim() || committing}
				>
					{isMonarch
						? committing
							? "Importing…"
							: "Import Budget"
						: committing
							? "Restoring…"
							: "Restore Budget"}
				</Button>
			</div>
		</form>
	);
}

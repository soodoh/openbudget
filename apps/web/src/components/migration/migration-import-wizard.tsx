import { AlertTriangle, Check, Upload } from "lucide-react";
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
import { ACCOUNT_TYPE_LABELS } from "@/lib/contracts/common";
import {
	MIGRATION_SOURCES,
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
	["transactionRules", "Transaction Rules"],
	["focusedViews", "Focused Views"],
	["importMappings", "Import mappings"],
];

/**
 * The **Migration Import** wizard: choose a source, upload its file, check
 * the preview, then restore it into a new Budget. `onCommitted` receives the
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
	const [name, setName] = useState("");
	const preview = useMigrationPreview();
	const commit = useCommitMigrationImport();
	const fileInputRef = useRef<HTMLInputElement>(null);

	async function chooseFile(file: File | undefined) {
		if (!file) return;
		const contents = await file.text();
		setUpload({ fileName: file.name, contents });
		commit.reset();
		preview.mutate(
			{ source, contents },
			{ onSuccess: (result) => setName(result.budget?.name ?? "") },
		);
	}

	function restart() {
		setUpload(null);
		setName("");
		preview.reset();
		commit.reset();
		if (fileInputRef.current) fileInputRef.current.value = "";
	}

	function submit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!upload || !name.trim()) return;
		commit.mutate(
			{ source, contents: upload.contents, name: name.trim() },
			{ onSuccess: (created) => onCommitted(created.id) },
		);
	}

	const result = preview.data;
	if (upload && result)
		return (
			<MigrationPreviewStep
				preview={result}
				fileName={upload.fileName}
				name={name}
				onNameChange={setName}
				onSubmit={submit}
				onBack={restart}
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
											onChange={() => setSource(option.id)}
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
					onChange={(event) => void chooseFile(event.target.files?.[0])}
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
	fileName,
	name,
	onNameChange,
	onSubmit,
	onBack,
	committing,
	commitError,
}: {
	preview: MigrationPreview;
	fileName: string;
	name: string;
	onNameChange: (name: string) => void;
	onSubmit: (event: React.SubmitEvent<HTMLFormElement>) => void;
	onBack: () => void;
	committing: boolean;
	commitError: string | null;
}) {
	const currency = preview.budget?.currency ?? "USD";
	return (
		<form className="space-y-6" onSubmit={onSubmit}>
			<p className="text-sm text-muted-foreground">File: {fileName}</p>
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
								<li key={warning.code}>{warning.message}</li>
							))}
						</ul>
					</AlertDescription>
				</Alert>
			)}
			{preview.counts && (
				<Card>
					<CardHeader>
						<CardTitle>What will be restored</CardTitle>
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
			{commitError && (
				<p role="alert" className="text-destructive">
					{commitError}
				</p>
			)}
			<div className="flex flex-wrap justify-end gap-2">
				<Button type="button" variant="outline" onClick={onBack}>
					Choose another file
				</Button>
				<Button
					type="submit"
					disabled={!preview.canCommit || !name.trim() || committing}
				>
					{committing ? "Restoring…" : "Restore Budget"}
				</Button>
			</div>
		</form>
	);
}

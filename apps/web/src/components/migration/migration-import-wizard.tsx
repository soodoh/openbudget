import { AlertTriangle, Check, ShieldCheck, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { TagPill } from "@/components/tags/tag-pill";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ACCOUNT_TYPE_LABELS, TAG_COLOR_LABELS } from "@/lib/contracts/common";
import {
	MIGRATION_SOURCE_ACCOUNT_TYPE_LABELS,
	MIGRATION_SOURCES,
	type MigrationPreview,
	type MigrationPreviewCounts,
	type MigrationSourceId,
	type YnabPlanSummary,
} from "@/lib/contracts/migration";
import { formatSafeCurrency } from "@/lib/currency";
import {
	useCommitMigrationImport,
	useListYnabPlans,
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

type YnabImportMethod = "api" | "zip";

function arrayBufferToBase64(buffer: ArrayBuffer): string {
	const bytes = new Uint8Array(buffer);
	const chunkSize = 0x8000;
	const parts: string[] = [];
	for (let offset = 0; offset < bytes.length; offset += chunkSize) {
		const chunk = bytes.subarray(offset, offset + chunkSize);
		parts.push(String.fromCharCode(...chunk));
	}
	return btoa(parts.join(""));
}

/**
 * The **Migration Import** wizard: choose a source, upload a backup or connect
 * YNAB via an in-memory PAT or offline Export ZIP, check the preview, then
 * import into a new Budget. `onCommitted` receives the new Budget's id.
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
	const [ynabMethod, setYnabMethod] = useState<YnabImportMethod>("api");
	const [ynabZipUpload, setYnabZipUpload] = useState<{
		fileName: string;
		zipBase64: string;
	} | null>(null);
	// Strictly in-memory React state: never persisted to browser storage.
	const [ynabToken, setYnabToken] = useState("");
	const [ynabPlans, setYnabPlans] = useState<YnabPlanSummary[] | null>(null);
	const [selectedYnabPlanId, setSelectedYnabPlanId] = useState("");
	const [name, setName] = useState("");

	const listYnabPlans = useListYnabPlans();
	const preview = useMigrationPreview();
	const commit = useCommitMigrationImport();
	const fileInputRef = useRef<HTMLInputElement>(null);
	const ynabZipInputRef = useRef<HTMLInputElement>(null);

	const resetMutationsRef = useRef(() => {});
	resetMutationsRef.current = () => {
		listYnabPlans.reset();
		preview.reset();
		commit.reset();
	};

	useEffect(() => {
		return () => {
			// Drop any transient PAT variables held in mutation state on unmount.
			resetMutationsRef.current();
		};
	}, []);

	function clearTransientState() {
		setUpload(null);
		setYnabZipUpload(null);
		setYnabToken("");
		setYnabPlans(null);
		setSelectedYnabPlanId("");
		setName("");
		listYnabPlans.reset();
		preview.reset();
		commit.reset();
		if (fileInputRef.current) fileInputRef.current.value = "";
		if (ynabZipInputRef.current) ynabZipInputRef.current.value = "";
	}

	function selectSource(nextSource: MigrationSourceId) {
		if (nextSource === source) return;
		clearTransientState();
		setYnabMethod("api");
		setSource(nextSource);
	}

	function selectYnabMethod(nextMethod: YnabImportMethod) {
		if (nextMethod === ynabMethod) return;
		clearTransientState();
		setYnabMethod(nextMethod);
	}

	async function chooseFile(file: File | undefined) {
		if (!file) return;
		const contents = await file.text();
		setUpload({ fileName: file.name, contents });
		commit.reset();
		preview.mutate(
			{ source: "openbudget_json", contents },
			{ onSuccess: (result) => setName(result.budget?.name ?? "") },
		);
	}

	async function chooseYnabZipFile(file: File | undefined) {
		if (!file) return;
		const zipBase64 = arrayBufferToBase64(await file.arrayBuffer());
		setYnabZipUpload({ fileName: file.name, zipBase64 });
		commit.reset();
		preview.mutate(
			{ source: "ynab", ynabZip: { fileName: file.name, zipBase64 } },
			{ onSuccess: (result) => setName(result.budget?.name ?? "") },
		);
	}

	function loadYnabPlans() {
		const token = ynabToken.trim();
		if (!token) return;
		setYnabPlans(null);
		setSelectedYnabPlanId("");
		preview.reset();
		commit.reset();
		listYnabPlans.mutate(
			{ accessToken: token },
			{
				onSuccess: ({ plans }) => {
					setYnabPlans(plans);
					setSelectedYnabPlanId(plans[0]?.id ?? "");
				},
			},
		);
	}

	function previewYnabPlan() {
		const token = ynabToken.trim();
		if (!token || !selectedYnabPlanId) return;
		commit.reset();
		preview.mutate(
			{
				source: "ynab",
				ynabApi: { accessToken: token, planId: selectedYnabPlanId },
			},
			{ onSuccess: (result) => setName(result.budget?.name ?? "") },
		);
	}

	function submit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		const trimmedName = name.trim();
		if (!trimmedName) return;

		if (source === "openbudget_json") {
			if (!upload) return;
			commit.mutate(
				{
					source: "openbudget_json",
					contents: upload.contents,
					name: trimmedName,
				},
				{ onSuccess: (created) => onCommitted(created.id) },
			);
			return;
		}

		if (source === "ynab") {
			if (ynabMethod === "zip") {
				if (!ynabZipUpload) return;
				commit.mutate(
					{
						source: "ynab",
						ynabZip: {
							fileName: ynabZipUpload.fileName,
							zipBase64: ynabZipUpload.zipBase64,
						},
						name: trimmedName,
					},
					{
						onSuccess: (created) => {
							clearTransientState();
							onCommitted(created.id);
						},
					},
				);
				return;
			}

			const token = ynabToken.trim();
			if (!token || !selectedYnabPlanId) return;
			commit.mutate(
				{
					source: "ynab",
					ynabApi: { accessToken: token, planId: selectedYnabPlanId },
					name: trimmedName,
				},
				{
					onSuccess: (created) => {
						clearTransientState();
						onCommitted(created.id);
					},
				},
			);
		}
	}

	const result = preview.data;
	const selectedYnabPlan = ynabPlans?.find(
		(plan) => plan.id === selectedYnabPlanId,
	);
	const showingOpenBudgetPreview =
		source === "openbudget_json" && upload && result;
	const showingYnabApiPreview =
		source === "ynab" &&
		ynabMethod === "api" &&
		Boolean(selectedYnabPlanId) &&
		result;
	const showingYnabZipPreview =
		source === "ynab" &&
		ynabMethod === "zip" &&
		Boolean(ynabZipUpload) &&
		result;

	if (
		showingOpenBudgetPreview ||
		showingYnabApiPreview ||
		showingYnabZipPreview
	) {
		const previewSourceMeta =
			source === "openbudget_json"
				? {
						sourcePrefix: "File",
						sourceLabel: upload?.fileName ?? "",
						errorTitle: "This file can't be imported",
					}
				: ynabMethod === "zip"
					? {
							sourcePrefix: "YNAB Export ZIP",
							sourceLabel: ynabZipUpload?.fileName ?? result.budget?.name ?? "",
							errorTitle: "This YNAB export ZIP can't be imported",
						}
					: {
							sourcePrefix: "YNAB Plan",
							sourceLabel:
								selectedYnabPlan?.name ??
								result.budget?.name ??
								selectedYnabPlanId,
							errorTitle: "This YNAB plan can't be imported",
						};
		return (
			<MigrationPreviewStep
				preview={result}
				sourcePrefix={previewSourceMeta.sourcePrefix}
				sourceLabel={previewSourceMeta.sourceLabel}
				errorTitle={previewSourceMeta.errorTitle}
				name={name}
				onNameChange={setName}
				onSubmit={submit}
				onBack={clearTransientState}
				committing={commit.isPending}
				commitError={commit.error?.message ?? null}
			/>
		);
	}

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

			{source === "openbudget_json" && (
				<FileUploadDropzone
					inputRef={fileInputRef}
					accept=".json,application/json"
					inputAriaLabel="Choose backup file"
					prompt={
						preview.isPending
							? `Reading ${upload?.fileName ?? "file"}…`
							: "Choose the Budget Backup's .json file"
					}
					buttonLabel="Choose File"
					disabled={preview.isPending}
					onSelectFile={(file) => void chooseFile(file)}
				/>
			)}

			{source === "ynab" && (
				<Tabs
					value={ynabMethod}
					onValueChange={(value) => selectYnabMethod(value as YnabImportMethod)}
				>
					<TabsList aria-label="YNAB import method">
						<TabsTrigger value="api">Connect YNAB API (PAT)</TabsTrigger>
						<TabsTrigger value="zip">Upload YNAB Export ZIP</TabsTrigger>
					</TabsList>
					<TabsContent value="api">
						<Card>
							<CardHeader>
								<CardTitle>Direct API Connection</CardTitle>
								<CardDescription className="flex items-start gap-2">
									<ShieldCheck className="mt-0.5 size-4 shrink-0" />
									<span>
										Your YNAB Personal Access Token is held only in memory for
										this session and is never saved to OpenBudget, SQLite,
										browser storage, or server logs.
									</span>
								</CardDescription>
							</CardHeader>
							<CardContent className="space-y-4">
								<div className="space-y-2">
									<Label htmlFor="ynab-pat">YNAB Personal Access Token</Label>
									<Input
										id="ynab-pat"
										type="password"
										autoComplete="off"
										spellCheck={false}
										placeholder="Paste your YNAB Personal Access Token"
										value={ynabToken}
										onChange={(event) => {
											setYnabToken(event.target.value);
											if (ynabPlans !== null) {
												setYnabPlans(null);
												setSelectedYnabPlanId("");
											}
											if (listYnabPlans.status !== "idle")
												listYnabPlans.reset();
											if (preview.status !== "idle") preview.reset();
										}}
									/>
								</div>
								<div>
									<Button
										type="button"
										variant="outline"
										disabled={!ynabToken.trim() || listYnabPlans.isPending}
										onClick={loadYnabPlans}
									>
										{listYnabPlans.isPending
											? "Loading YNAB Plans…"
											: "Load YNAB Plans"}
									</Button>
								</div>
								{listYnabPlans.error && (
									<p role="alert" className="text-sm text-destructive">
										{listYnabPlans.error.message}
									</p>
								)}
								{ynabPlans !== null && ynabPlans.length === 0 && (
									<p className="text-sm text-muted-foreground">
										No YNAB plans were found for this token.
									</p>
								)}
								{ynabPlans !== null && ynabPlans.length > 0 && (
									<div className="space-y-3 border-t pt-4">
										<div className="space-y-2">
											<Label htmlFor="ynab-plan">YNAB Plan</Label>
											<select
												id="ynab-plan"
												className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm disabled:cursor-not-allowed disabled:opacity-60"
												value={selectedYnabPlanId}
												disabled={preview.isPending}
												onChange={(event) =>
													setSelectedYnabPlanId(event.target.value)
												}
											>
												{ynabPlans.map((plan) => (
													<option key={plan.id} value={plan.id}>
														{plan.name}
														{plan.currencyCode ? ` (${plan.currencyCode})` : ""}
													</option>
												))}
											</select>
										</div>
										<Button
											type="button"
											disabled={
												!selectedYnabPlanId ||
												!ynabToken.trim() ||
												preview.isPending
											}
											onClick={previewYnabPlan}
										>
											{preview.isPending
												? "Loading Preview…"
												: "Preview Import"}
										</Button>
									</div>
								)}
							</CardContent>
						</Card>
					</TabsContent>
					<TabsContent value="zip">
						<Card>
							<CardHeader>
								<CardTitle>Offline Export Archive</CardTitle>
								<CardDescription>
									Upload a YNAB Export .zip archive containing both your Plan
									(*Plan*.csv or *Budget*.csv) and Register (*Register*.csv or
									*Register*.tsv) files.
								</CardDescription>
							</CardHeader>
							<CardContent>
								<FileUploadDropzone
									inputRef={ynabZipInputRef}
									accept=".zip,application/zip,application/x-zip-compressed"
									inputAriaLabel="Choose YNAB export ZIP file"
									prompt={
										preview.isPending
											? `Reading ${ynabZipUpload?.fileName ?? "archive"}…`
											: "Choose your YNAB Export .zip file"
									}
									buttonLabel="Choose ZIP File"
									disabled={preview.isPending}
									onSelectFile={(file) => void chooseYnabZipFile(file)}
								/>
							</CardContent>
						</Card>
					</TabsContent>
				</Tabs>
			)}

			{preview.error && (
				<p role="alert" className="text-destructive">
					{preview.error.message}
				</p>
			)}
		</div>
	);
}

function FileUploadDropzone({
	inputRef,
	accept,
	inputAriaLabel,
	prompt,
	buttonLabel,
	disabled,
	onSelectFile,
}: {
	inputRef: React.RefObject<HTMLInputElement | null>;
	accept: string;
	inputAriaLabel: string;
	prompt: string;
	buttonLabel: string;
	disabled: boolean;
	onSelectFile: (file: File | undefined) => void;
}) {
	return (
		<section className="flex flex-col items-center gap-2 rounded-lg border-2 border-dashed p-6 text-center">
			<Upload className="size-6 text-muted-foreground" />
			<p className="text-sm font-medium">{prompt}</p>
			<input
				ref={inputRef}
				type="file"
				accept={accept}
				aria-label={inputAriaLabel}
				className="sr-only"
				onChange={(event) => onSelectFile(event.target.files?.[0])}
			/>
			<Button
				type="button"
				variant="outline"
				size="sm"
				disabled={disabled}
				onClick={() => inputRef.current?.click()}
			>
				{buttonLabel}
			</Button>
		</section>
	);
}

function MigrationPreviewStep({
	preview,
	sourcePrefix,
	sourceLabel,
	errorTitle,
	name,
	onNameChange,
	onSubmit,
	onBack,
	committing,
	commitError,
}: {
	preview: MigrationPreview;
	sourcePrefix: string;
	sourceLabel: string;
	errorTitle: string;
	name: string;
	onNameChange: (name: string) => void;
	onSubmit: (event: React.SubmitEvent<HTMLFormElement>) => void;
	onBack: () => void;
	committing: boolean;
	commitError: string | null;
}) {
	const currency = preview.budget?.currency ?? "USD";
	const isYnab = preview.source === "ynab";

	return (
		<form className="space-y-6" onSubmit={onSubmit}>
			<p className="text-sm text-muted-foreground">
				{sourcePrefix}: {sourceLabel}
			</p>
			{preview.errors.length > 0 && (
				<Alert variant="destructive">
					<AlertTriangle />
					<AlertTitle>{errorTitle}</AlertTitle>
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
						<CardTitle>
							{isYnab ? "What will be imported" : "What will be restored"}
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
								{preview.accounts.map((account) => {
									const targetLabel = ACCOUNT_TYPE_LABELS[account.type];
									const sourceTypeLabel = account.sourceAccountType
										? (MIGRATION_SOURCE_ACCOUNT_TYPE_LABELS[
												account.sourceAccountType
											] ?? account.sourceAccountType)
										: null;
									const showSourceType =
										sourceTypeLabel !== null && sourceTypeLabel !== targetLabel;
									return (
										<tr key={account.ref} className="border-b last:border-0">
											<td className="py-1">
												{account.name}
												{account.closed && (
													<Badge variant="secondary" className="ml-2">
														Closed
													</Badge>
												)}
											</td>
											<td className="py-1">
												<span>{targetLabel}</span>
												{showSourceType && (
													<span className="ml-1.5 text-xs text-muted-foreground">
														({sourceTypeLabel})
													</span>
												)}
											</td>
											<td className="py-1 text-right tabular-nums">
												{account.transactionCount}
											</td>
											<td className="py-1 text-right tabular-nums">
												{formatSafeCurrency(account.balance, currency)}
											</td>
											<td className="py-1 text-right">
												{account.matches ? (
													<span className="inline-flex items-center gap-1">
														<Check className="size-4" /> Matches
													</span>
												) : (
													<span className="text-destructive">
														Source shows{" "}
														{formatSafeCurrency(
															account.sourceBalance ?? 0,
															currency,
														)}
													</span>
												)}
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</CardContent>
				</Card>
			)}
			{preview.flagTagMappings.length > 0 && (
				<Card>
					<CardHeader>
						<CardTitle>Flag → Tag Mapping</CardTitle>
					</CardHeader>
					<CardContent>
						<table className="w-full text-sm" aria-label="Flag to Tag mapping">
							<thead>
								<tr className="border-b text-left text-muted-foreground">
									<th className="py-1 font-normal">YNAB Flag</th>
									<th className="py-1 font-normal">OpenBudget Tag</th>
									<th className="py-1 text-right font-normal">Transactions</th>
								</tr>
							</thead>
							<tbody>
								{preview.flagTagMappings.map((mapping) => {
									const colorLabel = TAG_COLOR_LABELS[mapping.tagColor];
									const key = `${mapping.flagColor}:${mapping.tagName}`;
									return (
										<tr key={key} className="border-b last:border-0">
											<td className="py-1">
												{colorLabel}
												{mapping.flagName ? ` — ${mapping.flagName}` : ""}
											</td>
											<td className="py-1">
												<TagPill
													tag={{
														id: key,
														name: mapping.tagName,
														color: mapping.tagColor,
														isArchived: false,
													}}
												/>
											</td>
											<td className="py-1 text-right tabular-nums">
												{mapping.transactionCount}
											</td>
										</tr>
									);
								})}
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
					{isYnab ? "Start over" : "Choose another file"}
				</Button>
				<Button
					type="submit"
					disabled={!preview.canCommit || !name.trim() || committing}
				>
					{isYnab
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

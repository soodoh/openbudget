import { AlertTriangle, Check, ShieldCheck, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getTagColorStyle } from "@/components/tags/tag-styles";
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
import { ACCOUNT_TYPE_LABELS, TAG_COLOR_LABELS } from "@/lib/contracts/common";
import {
	MIGRATION_SOURCES,
	type MigrationPreview,
	type MigrationPreviewCounts,
	type MigrationSourceId,
	type YnabPlanSummary,
} from "@/lib/contracts/migration";
import { formatCurrency } from "@/lib/currency";
import {
	useCommitMigrationImport,
	useListYnabPlans,
	useMigrationPreview,
} from "@/lib/hooks/use-migration-import";
import { YNAB_ACCOUNT_TYPE_LABELS } from "@/lib/migration/ynab-shared";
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

/**
 * The **Migration Import** wizard: choose a source, upload a backup or connect
 * YNAB via an in-memory PAT, check the preview, then import into a new Budget.
 * `onCommitted` receives the new Budget's id.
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
	// Strictly in-memory React state: never persisted to browser storage.
	const [ynabToken, setYnabToken] = useState("");
	const [ynabPlans, setYnabPlans] = useState<YnabPlanSummary[] | null>(null);
	const [selectedYnabPlanId, setSelectedYnabPlanId] = useState("");
	const [name, setName] = useState("");

	const listYnabPlans = useListYnabPlans();
	const preview = useMigrationPreview();
	const commit = useCommitMigrationImport();
	const fileInputRef = useRef<HTMLInputElement>(null);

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
		setYnabToken("");
		setYnabPlans(null);
		setSelectedYnabPlanId("");
		setName("");
		listYnabPlans.reset();
		preview.reset();
		commit.reset();
		if (fileInputRef.current) fileInputRef.current.value = "";
	}

	function selectSource(nextSource: MigrationSourceId) {
		if (nextSource === source) return;
		clearTransientState();
		setSource(nextSource);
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
	const showingYnabPreview =
		source === "ynab" && Boolean(selectedYnabPlanId) && result;

	if (showingOpenBudgetPreview || showingYnabPreview) {
		const sourceLabel =
			source === "ynab"
				? (selectedYnabPlan?.name ?? result.budget?.name ?? selectedYnabPlanId)
				: (upload?.fileName ?? "");
		return (
			<MigrationPreviewStep
				preview={result}
				sourceLabel={sourceLabel}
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
			)}

			{source === "ynab" && (
				<Card>
					<CardHeader>
						<CardTitle>Connect YNAB API (PAT)</CardTitle>
						<CardDescription className="flex items-start gap-2">
							<ShieldCheck className="mt-0.5 size-4 shrink-0" />
							<span>
								Your YNAB Personal Access Token is held only in memory for this
								session and is never saved to OpenBudget, SQLite, browser
								storage, or server logs.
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
									if (listYnabPlans.error) listYnabPlans.reset();
									if (preview.error) preview.reset();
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
									{preview.isPending ? "Loading Preview…" : "Preview Import"}
								</Button>
							</div>
						)}
					</CardContent>
				</Card>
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
	sourceLabel,
	name,
	onNameChange,
	onSubmit,
	onBack,
	committing,
	commitError,
}: {
	preview: MigrationPreview;
	sourceLabel: string;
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
				{isYnab ? `YNAB Plan: ${sourceLabel}` : `File: ${sourceLabel}`}
			</p>
			{preview.errors.length > 0 && (
				<Alert variant="destructive">
					<AlertTriangle />
					<AlertTitle>
						{isYnab
							? "This YNAB plan can't be imported"
							: "This file can't be imported"}
					</AlertTitle>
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
										? (YNAB_ACCOUNT_TYPE_LABELS[account.sourceAccountType] ??
											account.sourceAccountType)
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
														{formatCurrency(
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
									const style = getTagColorStyle(mapping.tagColor);
									const colorLabel = TAG_COLOR_LABELS[mapping.tagColor];
									return (
										<tr
											key={`${mapping.flagColor}:${mapping.tagName}`}
											className="border-b last:border-0"
										>
											<td className="py-1">
												{colorLabel}
												{mapping.flagName ? ` — ${mapping.flagName}` : ""}
											</td>
											<td className="py-1">
												<span
													className={cn(
														"inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium",
														style.pillClass,
													)}
												>
													<span
														className={cn(
															"size-2 rounded-full",
															style.dotClass,
														)}
														aria-hidden="true"
													/>
													{mapping.tagName}
												</span>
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

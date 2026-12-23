import {
	AlertTriangle,
	Check,
	FileText,
	ShieldCheck,
	Upload,
	X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BudgetModeSelector } from "@/components/budget-mode-selector";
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
import {
	ACCOUNT_TYPE_LABELS,
	BUDGET_MODE_LABELS,
	CATEGORY_GROUP_KIND_LABELS,
	TAG_COLOR_LABELS,
} from "@/lib/contracts/common";
import {
	MIGRATION_SOURCE_ACCOUNT_TYPE_LABELS,
	MIGRATION_SOURCES,
	type MigrationNamedFile,
	type MigrationPreview,
	type MigrationPreviewAccount,
	type MigrationPreviewCounts,
	type MigrationSourceId,
	type MonarchBundlePayload,
	type MonarchImportOverrides,
	YNAB_IMPORT_TARGET_MODES,
	type YnabImportOptions,
	type YnabPlanSummary,
} from "@/lib/contracts/migration";
import { formatSafeCurrency } from "@/lib/currency";
import {
	useCommitMigrationImport,
	useListYnabPlans,
	useMigrationPreview,
} from "@/lib/hooks/use-migration-import";
import { cn } from "@/lib/utils";
import {
	MonarchAccountType,
	MonarchCategoryGroup,
	type MonarchClassificationControl,
} from "./monarch-preview-controls";
import {
	type CurrentBalances,
	type OpeningAnchorControl,
	OpeningAnchorField,
} from "./opening-anchor-field";

const COUNT_LABELS: Array<[keyof MigrationPreviewCounts, string]> = [
	["accounts", "Accounts"],
	["budgetAccounts", "Budget Accounts"],
	["trackingAccounts", "Tracking Accounts"],
	["investmentAccounts", "Investment Accounts"],
	["loanAccounts", "Loan Accounts"],
	["closedAccounts", "Closed accounts"],
	["categoryGroups", "Category Groups"],
	["categories", "Categories"],
	["payees", "Payees"],
	["tags", "Tags"],
	["transactions", "Transactions"],
	["splits", "Split lines"],
	["transfers", "Transfers"],
	["assignedMonths", "Months with Assigned"],
	["plannedMonths", "Months with Planned"],
	["plannedEntries", "Planned entries"],
	["targets", "Targets"],
	["targetSnoozes", "Target Snoozes"],
	["investmentHoldings", "Investment Holdings"],
	["investmentTransactions", "Investment Transactions"],
	["scheduledTransactions", "Scheduled Transactions"],
	["balanceSnapshots", "Account Balance Snapshots"],
	["transactionRules", "Transaction Rules"],
	["focusedViews", "Focused Views"],
	["importMappings", "Import mappings"],
];

type YnabImportMethod = "api" | "zip";

/** The YNAB Preview overrides the wizard always sends, defaults spelled out. */
type YnabOverrides = Required<YnabImportOptions>;

const DEFAULT_YNAB_OVERRIDES: YnabOverrides = {
	lineOfCreditAsCreditCard: [],
	targetMode: "zero_based",
	seedForecastPlanned: false,
};

const LINE_OF_CREDIT_CHOICES = {
	tracking: "Tracking Account (Other Liability)",
	credit_card: "Credit Card (Budget Account)",
} as const;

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
 * What a Monarch import can add to its Transactions CSVs: optional files and
 * the Preview overrides, defaults spelled out.
 */
interface MonarchOptions extends Required<MonarchImportOverrides> {
	balanceHistoryFile: MigrationNamedFile | null;
	budgetFile: MigrationNamedFile | null;
	/** Anchor balances the user entered or cleared in Preview. */
	currentBalances: CurrentBalances;
}

const NO_MONARCH_OPTIONS: MonarchOptions = {
	balanceHistoryFile: null,
	budgetFile: null,
	currentBalances: {},
	accountTypes: {},
	groupKinds: {},
	flexBuckets: {},
	targetMode: "forecast",
};

/** The overrides to send: only those the user changed. */
function changedMonarchOverrides({
	currentBalances,
	accountTypes,
	groupKinds,
	flexBuckets,
	targetMode,
}: MonarchOptions): MonarchImportOverrides {
	const changed = <T extends object>(choices: T) =>
		Object.keys(choices).length > 0 ? choices : undefined;
	return {
		currentBalances: changed(currentBalances),
		accountTypes: changed(accountTypes),
		groupKinds: changed(groupKinds),
		flexBuckets: changed(flexBuckets),
		targetMode:
			targetMode === NO_MONARCH_OPTIONS.targetMode ? undefined : targetMode,
	};
}

interface LoadedMonarchFile extends MigrationNamedFile {
	id: string;
}

function formatDayDistance(days: number): string {
	if (days === 0) return "Same day";
	return days === 1 ? "1 day apart" : `${days} days apart`;
}

/**
 * The **Migration Import** wizard: choose a source, upload a backup or Monarch
 * CSV bundle or connect YNAB via an in-memory PAT or offline Export ZIP, check
 * the preview, then import into a new Budget atomically. `onCommitted` receives
 * the new Budget's id.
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
	const [monarchFiles, setMonarchFiles] = useState<LoadedMonarchFile[]>([]);
	const [monarchOptions, setMonarchOptions] =
		useState<MonarchOptions>(NO_MONARCH_OPTIONS);
	// Strictly in-memory React state: never persisted to browser storage.
	const [ynabToken, setYnabToken] = useState("");
	const [ynabPlans, setYnabPlans] = useState<YnabPlanSummary[] | null>(null);
	const [selectedYnabPlanId, setSelectedYnabPlanId] = useState("");
	const [ynabOverrides, setYnabOverrides] = useState<YnabOverrides>(
		DEFAULT_YNAB_OVERRIDES,
	);
	/** The last preview, kept on screen while an override re-stages it. */
	const [heldPreview, setHeldPreview] = useState<MigrationPreview | null>(null);
	const [name, setName] = useState("");

	const listYnabPlans = useListYnabPlans();
	const preview = useMigrationPreview();
	const commit = useCommitMigrationImport();
	const fileInputRef = useRef<HTMLInputElement>(null);
	const ynabZipInputRef = useRef<HTMLInputElement>(null);
	const monarchFileInputRef = useRef<HTMLInputElement>(null);
	const nextFileIdRef = useRef(1);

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
		setMonarchFiles([]);
		setMonarchOptions(NO_MONARCH_OPTIONS);
		setYnabToken("");
		setYnabPlans(null);
		setSelectedYnabPlanId("");
		setYnabOverrides(DEFAULT_YNAB_OVERRIDES);
		setHeldPreview(null);
		setName("");
		listYnabPlans.reset();
		preview.reset();
		commit.reset();
		if (fileInputRef.current) fileInputRef.current.value = "";
		if (ynabZipInputRef.current) ynabZipInputRef.current.value = "";
		if (monarchFileInputRef.current) monarchFileInputRef.current.value = "";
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
		setYnabOverrides(DEFAULT_YNAB_OVERRIDES);
		setHeldPreview(null);
		commit.reset();
		preview.mutate(
			{
				source: "ynab",
				ynabZip: { fileName: file.name, zipBase64 },
				ynabOptions: DEFAULT_YNAB_OVERRIDES,
			},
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

	/** The payload the preview, every re-stage and the commit all send. */
	function monarchBundle(options: MonarchOptions): MonarchBundlePayload {
		const { balanceHistoryFile, budgetFile } = options;
		const overrides = changedMonarchOverrides(options);
		return {
			transactionsFiles: monarchFiles.map(({ fileName, contents }) => ({
				fileName,
				contents,
			})),
			...(balanceHistoryFile && { balanceHistoryFile }),
			...(budgetFile && { budgetFile }),
			...(Object.values(overrides).some((value) => value !== undefined) && {
				overrides,
			}),
		};
	}

	function previewMonarch() {
		if (monarchFiles.length === 0) return;
		commit.reset();
		preview.mutate(
			{ source: "monarch", bundle: monarchBundle(monarchOptions) },
			{ onSuccess: (result) => setName(result.budget?.name ?? "") },
		);
	}

	/** Changes the Monarch options, re-staging the preview if one is shown. */
	function changeMonarchOptions(change: Partial<MonarchOptions>) {
		const next = { ...monarchOptions, ...change };
		setMonarchOptions(next);
		commit.reset();
		const staged = preview.data ?? heldPreview;
		if (!staged) {
			preview.reset();
			return;
		}
		setHeldPreview(staged);
		preview.mutate(
			{ source: "monarch", bundle: monarchBundle(next) },
			{
				onSuccess: (result) => {
					setHeldPreview(null);
					setName((current) => current || (result.budget?.name ?? ""));
				},
			},
		);
	}

	async function chooseMonarchBudgetFile(file: File) {
		const contents = await file.text();
		changeMonarchOptions({ budgetFile: { fileName: file.name, contents } });
	}

	/** Cleared anchors were for the old file's snapshots, so they start over. */
	function changeMonarchBalanceHistoryFile(next: MigrationNamedFile | null) {
		changeMonarchOptions({
			balanceHistoryFile: next,
			currentBalances: Object.fromEntries(
				Object.entries(monarchOptions.currentBalances).filter(
					([, balance]) => balance !== null,
				),
			),
		});
	}

	async function chooseMonarchBalanceHistoryFile(file: File) {
		const contents = await file.text();
		changeMonarchBalanceHistoryFile({ fileName: file.name, contents });
	}

	const changeOpeningAnchor: OpeningAnchorControl["onChange"] = (
		{ ref },
		currentBalance,
	) => {
		const { [ref]: _, ...currentBalances } = monarchOptions.currentBalances;
		if (currentBalance !== undefined) currentBalances[ref] = currentBalance;
		changeMonarchOptions({ currentBalances });
	};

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
		setYnabOverrides(DEFAULT_YNAB_OVERRIDES);
		setHeldPreview(null);
		commit.reset();
		preview.mutate(
			{
				source: "ynab",
				ynabApi: { accessToken: token, planId: selectedYnabPlanId },
				ynabOptions: DEFAULT_YNAB_OVERRIDES,
			},
			{ onSuccess: (result) => setName(result.budget?.name ?? "") },
		);
	}

	/** The YNAB source the current preview was staged from, or null. */
	function ynabSourceInput() {
		if (ynabMethod === "zip") {
			if (!ynabZipUpload) return null;
			return {
				ynabZip: {
					fileName: ynabZipUpload.fileName,
					zipBase64: ynabZipUpload.zipBase64,
				},
			};
		}
		const token = ynabToken.trim();
		if (!token || !selectedYnabPlanId) return null;
		return {
			ynabApi: { accessToken: token, planId: selectedYnabPlanId },
		};
	}

	/** Applies a Preview override and re-stages the YNAB preview with it. */
	function changeYnabOverrides(next: YnabOverrides) {
		const sourceInput = ynabSourceInput();
		if (!sourceInput) return;
		setYnabOverrides(next);
		setHeldPreview(preview.data ?? heldPreview);
		commit.reset();
		preview.mutate(
			{ source: "ynab", ...sourceInput, ynabOptions: next },
			{ onSuccess: () => setHeldPreview(null) },
		);
	}

	function backFromPreview() {
		if (source === "monarch") {
			setHeldPreview(null);
			preview.reset();
			commit.reset();
			return;
		}
		clearTransientState();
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

		if (source === "monarch") {
			if (monarchFiles.length === 0) return;
			commit.mutate(
				{
					source: "monarch",
					bundle: monarchBundle(monarchOptions),
					name: trimmedName,
				},
				{ onSuccess: (created) => onCommitted(created.id) },
			);
			return;
		}

		if (source === "ynab") {
			const sourceInput = ynabSourceInput();
			if (!sourceInput) return;
			commit.mutate(
				{
					source: "ynab",
					...sourceInput,
					ynabOptions: ynabOverrides,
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

	const result = preview.data ?? heldPreview ?? undefined;
	const monarchOptionalSlots = source === "monarch" && (
		<>
			<OptionalCsvSlot
				label="Balance History CSV"
				description="Adds past account balances and sets each account's Starting Balance."
				inputAriaLabel="Choose Monarch Balance History CSV file"
				fileName={monarchOptions.balanceHistoryFile?.fileName ?? null}
				disabled={preview.isPending || commit.isPending}
				onChoose={(file) => void chooseMonarchBalanceHistoryFile(file)}
				onRemove={() => changeMonarchBalanceHistoryFile(null)}
			/>
			<OptionalCsvSlot
				label="Budget CSV"
				description="Adds your Category Groups and monthly Planned amounts."
				inputAriaLabel="Choose Monarch Budget CSV file"
				fileName={monarchOptions.budgetFile?.fileName ?? null}
				disabled={preview.isPending || commit.isPending}
				onChoose={(file) => void chooseMonarchBudgetFile(file)}
				onRemove={() => changeMonarchOptions({ budgetFile: null })}
			/>
		</>
	);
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
	const showingMonarchPreview =
		source === "monarch" && monarchFiles.length > 0 && result;

	if (
		showingOpenBudgetPreview ||
		showingYnabApiPreview ||
		showingYnabZipPreview ||
		showingMonarchPreview
	) {
		const previewSourceMeta =
			source === "openbudget_json"
				? {
						sourcePrefix: "File",
						sourceLabel: upload?.fileName ?? "",
						errorTitle: "This file can't be imported",
					}
				: source === "monarch"
					? {
							sourcePrefix: monarchFiles.length === 1 ? "File" : "Files",
							sourceLabel: monarchFiles.map((file) => file.fileName).join(", "),
							errorTitle: "This file can't be imported",
						}
					: ynabMethod === "zip"
						? {
								sourcePrefix: "YNAB Export ZIP",
								sourceLabel:
									ynabZipUpload?.fileName ?? result.budget?.name ?? "",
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
				onBack={backFromPreview}
				committing={commit.isPending}
				commitError={commit.error?.message ?? null}
				ynabOverrides={
					source === "ynab"
						? {
								value: ynabOverrides,
								onChange: changeYnabOverrides,
								restaging: preview.isPending,
							}
						: null
				}
				monarchClassification={
					source === "monarch"
						? {
								value: monarchOptions,
								onChange: changeMonarchOptions,
								disabled: commit.isPending,
							}
						: null
				}
				optionalFiles={monarchOptionalSlots}
				openingAnchors={{
					currentBalances: monarchOptions.currentBalances,
					onChange: changeOpeningAnchor,
					disabled: commit.isPending,
				}}
				restaging={preview.isPending}
				restageError={heldPreview ? (preview.error?.message ?? null) : null}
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

			{source === "monarch" && (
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
					{monarchOptionalSlots}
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

/** One optional CSV of a Monarch bundle: choose it, or see and remove it. */
function OptionalCsvSlot({
	label,
	description,
	inputAriaLabel,
	fileName,
	disabled,
	onChoose,
	onRemove,
}: {
	label: string;
	description: string;
	inputAriaLabel: string;
	/** The loaded file, or null when the slot is empty. */
	fileName: string | null;
	disabled: boolean;
	onChoose: (file: File) => void;
	onRemove: () => void;
}) {
	const inputRef = useRef<HTMLInputElement>(null);
	return (
		<section
			aria-label={`${label} (optional)`}
			className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 text-sm"
		>
			<div className="space-y-1">
				<p className="font-medium">
					{label}{" "}
					<span className="font-normal text-muted-foreground">(optional)</span>
				</p>
				<p className="text-muted-foreground text-xs">{description}</p>
			</div>
			{fileName === null ? (
				<>
					<input
						ref={inputRef}
						type="file"
						accept=".csv,text/csv"
						aria-label={inputAriaLabel}
						className="sr-only"
						disabled={disabled}
						onChange={(event) => {
							const file = event.target.files?.[0];
							if (file) onChoose(file);
						}}
					/>
					<Button
						type="button"
						variant="outline"
						size="sm"
						disabled={disabled}
						onClick={() => inputRef.current?.click()}
					>
						Choose {label}
					</Button>
				</>
			) : (
				<div className="flex min-w-0 items-center gap-2">
					<FileText className="size-4 shrink-0 text-muted-foreground" />
					<span className="min-w-0 break-all">{fileName}</span>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						aria-label={`Remove ${label} ${fileName}`}
						disabled={disabled}
						onClick={onRemove}
					>
						<X className="size-4" />
					</Button>
				</div>
			)}
		</section>
	);
}

interface YnabOverridesControl {
	value: YnabOverrides;
	onChange: (next: YnabOverrides) => void;
	/** True while a changed override re-stages the preview. */
	restaging: boolean;
}

/**
 * The YNAB target **Budget Mode** override: Zero-Based Mode (default) or
 * Forecast Mode, which omits Zero-Based-only data and can seed **Planned**.
 */
function YnabBudgetModeOverride({
	control,
}: {
	control: YnabOverridesControl;
}) {
	const { value, onChange, restaging } = control;
	const forecast = value.targetMode === "forecast";
	return (
		<CardContent className="space-y-3">
			<fieldset className="space-y-2" disabled={restaging}>
				<legend className="mb-2 text-sm font-medium">Import as</legend>
				<div className="flex flex-wrap gap-4 text-sm">
					{YNAB_IMPORT_TARGET_MODES.map((mode) => (
						<label key={mode} className="flex items-center gap-2">
							<input
								type="radio"
								name="ynab-target-mode"
								value={mode}
								checked={value.targetMode === mode}
								onChange={() =>
									onChange({
										...value,
										targetMode: mode,
										seedForecastPlanned:
											mode === "forecast" ? value.seedForecastPlanned : false,
									})
								}
							/>
							{BUDGET_MODE_LABELS[mode]}
						</label>
					))}
				</div>
			</fieldset>
			{forecast && (
				<>
					<Alert>
						<AlertTriangle />
						<AlertTitle>Omitted in Forecast Mode</AlertTitle>
						<AlertDescription>
							Forecast Mode has no Targets or Credit Card Payment Categories, so
							YNAB Targets, Target Snoozes, Assigned history, and Credit Card
							Payment Categories aren't imported. Credit card payments import as
							plain transfers.
						</AlertDescription>
					</Alert>
					<label className="flex items-center gap-2 text-sm">
						<input
							type="checkbox"
							checked={value.seedForecastPlanned}
							disabled={restaging}
							onChange={(event) =>
								onChange({
									...value,
									seedForecastPlanned: event.target.checked,
								})
							}
						/>
						Seed monthly Planned amounts from the latest month's Assigned
					</label>
				</>
			)}
		</CardContent>
	);
}

/** A per-account toggle importing a `lineOfCredit` as a Credit Card Budget Account. */
function LineOfCreditOverride({
	account,
	control,
}: {
	account: MigrationPreviewAccount;
	control: YnabOverridesControl;
}) {
	const { value, onChange, restaging } = control;
	const asCreditCard = value.lineOfCreditAsCreditCard.includes(account.ref);
	return (
		<select
			aria-label={`Import ${account.name} as`}
			className="mt-1 block h-8 rounded-md border border-input bg-background px-2 text-xs disabled:cursor-not-allowed disabled:opacity-60"
			value={asCreditCard ? "credit_card" : "tracking"}
			disabled={restaging}
			onChange={(event) => {
				const others = value.lineOfCreditAsCreditCard.filter(
					(ref) => ref !== account.ref,
				);
				onChange({
					...value,
					lineOfCreditAsCreditCard:
						event.target.value === "credit_card"
							? [...others, account.ref]
							: others,
				});
			}}
		>
			{Object.entries(LINE_OF_CREDIT_CHOICES).map(([choice, label]) => (
				<option key={choice} value={choice}>
					{label}
				</option>
			))}
		</select>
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
	ynabOverrides,
	monarchClassification,
	optionalFiles,
	openingAnchors,
	restaging,
	restageError,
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
	/** The YNAB Preview overrides; null for other sources. */
	ynabOverrides: YnabOverridesControl | null;
	/** The Monarch Preview classification; null for other sources. */
	monarchClassification: MonarchClassificationControl | null;
	/** Slots for optional files the user can add or remove from the preview. */
	optionalFiles: React.ReactNode;
	/** Used for accounts whose preview has an `openingAnchor`. */
	openingAnchors: OpeningAnchorControl;
	/** True while a change made here re-stages the preview. */
	restaging: boolean;
	/** Why the last re-stage failed, if it did. */
	restageError: string | null;
}) {
	const currency = preview.budget?.currency ?? "USD";
	const isYnab = preview.source === "ynab";
	const isMonarch = preview.source === "monarch";
	const isExternalImport = isYnab || isMonarch;
	const canAnchor = preview.accounts.some(
		({ openingAnchor }) => openingAnchor !== null,
	);
	/** Only Forecast Mode has income groups and Flex Buckets to choose. */
	const groupControl =
		preview.budget?.mode === "forecast" ? monarchClassification : null;
	const transferPairing = preview.transferPairing;
	const hasTransfers =
		transferPairing !== null &&
		(transferPairing.paired.length > 0 || transferPairing.unpaired.length > 0);

	return (
		<form className="space-y-6" onSubmit={onSubmit}>
			<p className="text-sm text-muted-foreground">
				{sourcePrefix}: {sourceLabel}
			</p>
			{optionalFiles}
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
						{ynabOverrides && (
							<YnabBudgetModeOverride control={ynabOverrides} />
						)}
						{monarchClassification && (
							<CardContent>
								<BudgetModeSelector
									name="monarch-target-mode"
									legend="Import as"
									value={monarchClassification.value.targetMode}
									disabled={monarchClassification.disabled}
									onChange={(targetMode) =>
										monarchClassification.onChange({ targetMode })
									}
								/>
							</CardContent>
						)}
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
							{isExternalImport
								? "What will be imported"
								: "What will be restored"}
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
						{canAnchor && (
							<CardDescription>
								Enter an account's current balance to add a Starting Balance
								that makes up the difference, or clear it to import only the
								transactions.
							</CardDescription>
						)}
					</CardHeader>
					<CardContent className="overflow-x-auto">
						<table className="w-full text-sm" aria-label="Account balances">
							<thead>
								<tr className="border-b text-left text-muted-foreground">
									<th className="py-1 font-normal">Account</th>
									<th className="py-1 pl-3 font-normal">Type</th>
									<th className="py-1 pl-3 text-right font-normal">
										Transactions
									</th>
									{canAnchor && (
										<th className="py-1 pl-3 text-right font-normal">
											Anchor balance
										</th>
									)}
									<th className="py-1 pl-3 text-right font-normal">Balance</th>
									<th className="py-1 pl-3 text-right font-normal">Check</th>
								</tr>
							</thead>
							<tbody>
								{preview.accounts.map((account) => {
									const typeOverride =
										ynabOverrides && account.canOverrideAsCreditCard ? (
											<LineOfCreditOverride
												account={account}
												control={ynabOverrides}
											/>
										) : null;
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
											<td className="py-1 pl-3">
												{monarchClassification ? (
													<MonarchAccountType
														account={account}
														control={monarchClassification}
													/>
												) : (
													<span>{targetLabel}</span>
												)}
												{showSourceType && (
													<span className="ml-1.5 text-xs text-muted-foreground">
														({sourceTypeLabel})
													</span>
												)}
												{typeOverride}
											</td>
											<td className="py-1 pl-3 text-right tabular-nums">
												{account.transactionCount}
											</td>
											{canAnchor && (
												<td className="py-1 pl-3">
													{account.openingAnchor && (
														<OpeningAnchorField
															account={account}
															anchor={account.openingAnchor}
															currency={currency}
															control={openingAnchors}
														/>
													)}
												</td>
											)}
											<td className="py-1 pl-3 text-right tabular-nums">
												{formatSafeCurrency(account.balance, currency)}
											</td>
											<td className="py-1 pl-3 text-right">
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
			{preview.categoryGroups.length > 0 && (
				<Card>
					<CardHeader>
						<CardTitle>Category Groups &amp; Categories</CardTitle>
						{monarchClassification && (
							<CardDescription>
								{groupControl
									? "Set each Category Group to Income or Expense, and each expense Category's Flex Bucket."
									: "Switch to Forecast Mode to change which Category Groups are Income. Zero-Based Mode leaves those out."}
							</CardDescription>
						)}
					</CardHeader>
					<CardContent>
						<ul
							className="space-y-4"
							aria-label="Category Groups &amp; Categories"
						>
							{preview.categoryGroups.map((group, groupIndex) => (
								// biome-ignore lint/suspicious/noArrayIndexKey: names can repeat
								<li key={groupIndex} className="space-y-2">
									{groupControl ? (
										<MonarchCategoryGroup
											group={group}
											control={groupControl}
										/>
									) : (
										<>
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
										</>
									)}
								</li>
							))}
						</ul>
					</CardContent>
				</Card>
			)}
			{preview.tags.length > 0 && preview.flagTagMappings.length === 0 && (
				<Card>
					<CardHeader>
						<CardTitle>Tags</CardTitle>
					</CardHeader>
					<CardContent className="flex flex-wrap gap-1.5">
						{preview.tags.map((tagItem, tagIndex) => (
							<TagPill
								// biome-ignore lint/suspicious/noArrayIndexKey: names can repeat in invalid backups
								key={`${tagItem.name}:${tagIndex}`}
								tag={{
									id: `preview-tag-${tagIndex}`,
									name: tagItem.name,
									color: tagItem.color,
									isArchived: false,
								}}
							/>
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
								<div className="overflow-x-auto">
									<table
										className="w-full text-xs sm:text-sm"
										aria-label="Paired transfers"
									>
										<thead>
											<tr className="border-b text-left text-muted-foreground">
												<th className="py-1 font-normal">From</th>
												<th className="py-1 pl-2 sm:pl-3 font-normal">To</th>
												<th className="py-1 pl-2 sm:pl-3 font-normal">Dates</th>
												<th className="py-1 pl-2 sm:pl-3 text-right font-normal">
													Amount
												</th>
												<th className="py-1 pl-2 sm:pl-3 text-right font-normal">
													Timing
												</th>
											</tr>
										</thead>
										<tbody>
											{transferPairing.paired.map((pair, index) => (
												// biome-ignore lint/suspicious/noArrayIndexKey: identical transfers can repeat
												<tr key={index} className="border-b last:border-0">
													<td className="py-1">{pair.fromAccount}</td>
													<td className="py-1 pl-2 sm:pl-3">
														{pair.toAccount}
													</td>
													<td className="py-1 pl-2 sm:pl-3 tabular-nums">
														<span className="whitespace-nowrap">
															{pair.outflowDate}
														</span>
														{pair.outflowDate !== pair.inflowDate && (
															<>
																{" → "}
																<span className="whitespace-nowrap">
																	{pair.inflowDate}
																</span>
															</>
														)}
													</td>
													<td className="py-1 pl-2 sm:pl-3 text-right tabular-nums">
														{formatSafeCurrency(pair.amount, currency)}
													</td>
													<td className="py-1 pl-2 sm:pl-3 text-right">
														{formatDayDistance(pair.dayDistance)}
													</td>
												</tr>
											))}
										</tbody>
									</table>
								</div>
							</div>
						)}
						{transferPairing.unpaired.length > 0 && (
							<div className="space-y-2">
								<h4 className="text-sm font-medium">
									Unpaired transfers ({transferPairing.unpaired.length})
								</h4>
								<div className="overflow-x-auto">
									<table
										className="w-full text-xs sm:text-sm"
										aria-label="Unpaired transfers"
									>
										<thead>
											<tr className="border-b text-left text-muted-foreground">
												<th className="py-1 font-normal">Account</th>
												<th className="py-1 pl-2 sm:pl-3 font-normal">Date</th>
												<th className="py-1 pl-2 sm:pl-3 font-normal">
													Category
												</th>
												<th className="py-1 pl-2 sm:pl-3 font-normal">Payee</th>
												<th className="py-1 pl-2 sm:pl-3 text-right font-normal">
													Amount
												</th>
											</tr>
										</thead>
										<tbody>
											{transferPairing.unpaired.map((row, index) => (
												// biome-ignore lint/suspicious/noArrayIndexKey: identical rows can repeat
												<tr key={index} className="border-b last:border-0">
													<td className="py-1">{row.account}</td>
													<td className="py-1 pl-2 sm:pl-3 whitespace-nowrap tabular-nums">
														{row.date}
													</td>
													<td className="py-1 pl-2 sm:pl-3">
														{row.categoryLabel}
													</td>
													<td className="py-1 pl-2 sm:pl-3">
														{row.payee ?? "—"}
													</td>
													<td className="py-1 pl-2 sm:pl-3 text-right tabular-nums">
														{formatSafeCurrency(row.amount, currency)}
													</td>
												</tr>
											))}
										</tbody>
									</table>
								</div>
							</div>
						)}
					</CardContent>
				</Card>
			)}
			{restageError && (
				<p role="alert" className="text-destructive">
					{restageError}
				</p>
			)}
			{commitError && (
				<p role="alert" className="text-destructive">
					{commitError}
				</p>
			)}
			<div className="flex flex-wrap justify-end gap-2">
				<Button type="button" variant="outline" onClick={onBack}>
					{isYnab
						? "Start over"
						: isMonarch
							? "Back to files"
							: "Choose another file"}
				</Button>
				<Button
					type="submit"
					disabled={
						!preview.canCommit ||
						!name.trim() ||
						committing ||
						restaging ||
						restageError !== null
					}
				>
					{isExternalImport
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

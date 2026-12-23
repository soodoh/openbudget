import { createHash } from "node:crypto";
import {
	type Day,
	dayDistance,
	type FlexBucket,
	foldPayeeName,
	isCrossBoundaryTransfer,
	isValidMinor,
	type Minor,
	SYSTEM_PAYEE_NAMES,
	TAG_COLORS,
} from "@/lib/contracts/common";
import {
	BUDGETING_SCOPE_NOT_CONFIGURED,
	FLEX_BUCKET_NOT_CONFIGURED,
	isForecastExpenseGroup,
	type PlanningGroupKind,
	ROLLOVER_NOT_CONFIGURED,
	type RolloverColumns,
} from "@/lib/contracts/forecast";
import type {
	MigrationPreviewMemberAttribution,
	MigrationPreviewPairedTransfer,
	MigrationPreviewTransferPairing,
	MigrationPreviewUnpairedTransfer,
	MigrationWarning,
	MonarchBundlePayload,
} from "@/lib/contracts/migration";
import { currentBudgetMonth } from "@/lib/planning/budget-month";
import { defaultRolloverForBucket } from "@/lib/planning/forecast-rollover";
import {
	ImportServiceError,
	parseCsv,
	parseImportAmount,
	parseImportDate,
} from "@/lib/services/import-service";
import { groupBy } from "../group-by";
import type {
	NormalizedAccount,
	NormalizedBalanceSnapshot,
	NormalizedBudgetImport,
	NormalizedCategory,
	NormalizedCategoryGroup,
	NormalizedPayee,
	NormalizedPlannedEntry,
	NormalizedTag,
	NormalizedTransaction,
} from "../normalized-import";
import type {
	MigrationAccountPreviewMetadata,
	MigrationParseResult,
	MigrationSourceAdapter,
} from "../source-adapter";
import {
	defaultMonarchAccountType,
	monarchAccountClassification,
} from "./monarch-account-type";
import { parseMonarchBalanceHistoryCsv } from "./monarch-balance-history-csv";
import { parseMonarchBudgetCsv } from "./monarch-budget-csv";
import { anchorOpeningBalance } from "./monarch-opening-balance";
import {
	cell,
	isRecognizedIncomeName,
	MONARCH_CURRENCY,
	normalizeKeyPart,
} from "./monarch-shared";
import { convertMonarchToZeroBased } from "./monarch-target-mode";

const DEFAULT_BUDGET_NAME = "Monarch Money";
const DEFAULT_TIMEZONE = "UTC";
const INCOME_GROUP_NAME = "Income";
const EXPENSE_GROUP_NAME = "Expenses";
const MAX_REPORTED_ERRORS = 20;
const MONARCH_TRANSFER_PAIRING_WINDOW_DAYS = 3;
const OWNER_MAPPED_TO_LABEL = "Shared (importing user)";

/** What every imported ledger row shares, opening entries included. */
const IMPORTED_ENTRY_DEFAULTS = {
	cleared: true,
	reconciled: false,
	transferRef: null,
	reviewStatus: "reviewed",
	reviewNote: null,
	externalTransactionId: null,
	matchState: "none",
	matchedPreviousSnapshot: null,
	transferPairSnapshot: null,
	transferPairUnlinked: false,
	scheduleRef: null,
	createdAt: null,
} as const satisfies Partial<NormalizedTransaction>;

interface ColumnIndexes {
	date: number;
	account: number;
	amount: number;
	merchant: number | undefined;
	category: number | undefined;
	originalStatement: number | undefined;
	notes: number | undefined;
	tags: number | undefined;
	owner: number | undefined;
	hidden: number | undefined;
	id: number | undefined;
}

interface ParsedMonarchRow {
	stableIndex: number;
	date: Day;
	accountName: string;
	amount: Minor;
	merchant: string | null;
	rawCategory: string | null;
	originalStatement: string | null;
	notes: string | null;
	tags: string[];
	owner: string | null;
	isHidden: boolean;
	importId: string;
}

/** A row as its file lists it, before the overlap between files is dropped. */
interface MonarchFileRow
	extends Omit<ParsedMonarchRow, "stableIndex" | "importId"> {
	id: string | null;
	/** What a row with an `Id` and one without it are matched on. */
	contentKey: string;
}

function normalizeHeader(header: string): string {
	return header
		.trim()
		.toLowerCase()
		.replace(/[_-]+/g, " ")
		.replace(/\s+/g, " ");
}

function isMonarchTransferCategory(name: string | null): boolean {
	if (!name) return false;
	const normalized = name.trim().toLowerCase().replace(/\s+/g, " ");
	return normalized === "transfer" || normalized === "credit card payment";
}

function parseHiddenFlag(raw: string): boolean {
	const normalized = raw.trim().toLowerCase();
	return normalized === "true" || normalized === "yes" || normalized === "1";
}

function parseTagsCell(raw: string): string[] {
	if (!raw.trim()) return [];
	const seen = new Set<string>();
	const tags: string[] = [];
	for (const part of raw.split(",")) {
		const trimmed = part.trim();
		if (!trimmed) continue;
		const key = normalizeKeyPart(trimmed);
		if (seen.has(key)) continue;
		seen.add(key);
		tags.push(trimmed);
	}
	return tags;
}

function resolveColumns(
	headerRow: string[],
	fileName: string,
	errors: string[],
): ColumnIndexes | null {
	const byName = new Map<string, number>();
	for (let i = 0; i < headerRow.length; i++) {
		const normalized = normalizeHeader(headerRow[i] ?? "");
		if (normalized && !byName.has(normalized)) {
			byName.set(normalized, i);
		}
	}

	const date = byName.get("date");
	const account = byName.get("account");
	const amount = byName.get("amount");
	const missing: string[] = [];
	if (date === undefined) missing.push("Date");
	if (account === undefined) missing.push("Account");
	if (amount === undefined) missing.push("Amount");

	if (missing.length > 0) {
		errors.push(
			`${fileName}: missing required column${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}.`,
		);
		return null;
	}

	return {
		date: date as number,
		account: account as number,
		amount: amount as number,
		merchant: byName.get("merchant"),
		category: byName.get("category"),
		originalStatement: byName.get("original statement"),
		notes: byName.get("notes"),
		tags: byName.get("tags"),
		owner: byName.get("owner"),
		hidden:
			byName.get("hidden") ??
			byName.get("hide from reports") ??
			byName.get("is hidden"),
		id: byName.get("id") ?? byName.get("transaction id"),
	};
}

/** The Rollover a Category gets when its **Flex Bucket** is chosen in the app. */
function rolloverForBucket(bucket: FlexBucket): RolloverColumns {
	if (!defaultRolloverForBucket(bucket)) return { ...ROLLOVER_NOT_CONFIGURED };
	return {
		...ROLLOVER_NOT_CONFIGURED,
		rolloverEnabled: true,
		rolloverStartMonth: currentBudgetMonth(DEFAULT_TIMEZONE),
	};
}

/** A file's text without its byte order mark or Windows line endings. */
function readingOrderKey(contents: string): string {
	return contents.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
}

function computeContentHashImportId(
	baseKey: string,
	occurrenceIndex: number,
): string {
	const digest = createHash("sha256")
		.update(`${baseKey}\u0000${occurrenceIndex}`)
		.digest("hex")
		.slice(0, 24);
	return `monarch:hash:${digest}`;
}

/** The `Id`s that any file lists each content under. */
function idsByContent(
	rows: readonly MonarchFileRow[],
): Map<string, Set<string>> {
	const ids = new Map<string, Set<string>>();
	for (const { id, contentKey } of rows) {
		if (!id) continue;
		ids.set(contentKey, (ids.get(contentKey) ?? new Set()).add(id));
	}
	return ids;
}

/**
 * One file's rows without an `Id` that repeat a row with one. An `Id` stands for
 * at most one of them, and for none when the file lists that `Id` itself.
 */
function rowsRepeatingAnId(
	rows: readonly MonarchFileRow[],
	ids: ReadonlyMap<string, ReadonlySet<string>>,
): Set<MonarchFileRow> {
	const ownIds = new Set(rows.map(({ id }) => id));
	const rowById = new Map<string, MonarchFileRow>();
	// A recategorized `Id` has several contents, so taking one may move an
	// earlier row to another `Id` to match as many rows as possible.
	const claim = (row: MonarchFileRow, tried: Set<string>): boolean => {
		tried.add(row.contentKey);
		const candidates = [...(ids.get(row.contentKey) ?? [])].filter(
			(id) => !ownIds.has(id),
		);
		const free = candidates.find((id) => !rowById.has(id));
		if (free) {
			rowById.set(free, row);
			return true;
		}
		for (const id of candidates) {
			const holder = rowById.get(id);
			if (!holder || tried.has(holder.contentKey)) continue;
			if (!claim(holder, tried)) continue;
			rowById.set(id, row);
			return true;
		}
		return false;
	};
	// In content order, so files listing the same rows leave the same ones over.
	const withoutId = rows
		.filter(({ id }) => !id)
		.sort((a, b) => a.contentKey.localeCompare(b.contentKey));
	for (const row of withoutId) claim(row, new Set());
	return new Set(rowById.values());
}

/**
 * Drops the rows that overlapping files repeat. Rows with an `Id` match on it.
 * A row without one is dropped when it repeats a row with an `Id` of the same
 * content in another file, whichever is read first. The rest match on their
 * content and its occurrence among them in the file.
 */
function dedupeMonarchRows(
	files: readonly (readonly MonarchFileRow[])[],
): ParsedMonarchRow[] {
	const ids = idsByContent(files.flat());
	const seenImportIds = new Set<string>();
	const dedupedRows: ParsedMonarchRow[] = [];

	for (const rows of files) {
		const repeats = rowsRepeatingAnId(rows, ids);
		const occurrences = new Map<string, number>();
		for (const row of rows) {
			if (repeats.has(row)) continue;
			const { id, contentKey, ...fields } = row;
			let importId: string;
			if (id) {
				importId = `monarch:${id}`;
			} else {
				const occurrence = occurrences.get(contentKey) ?? 0;
				occurrences.set(contentKey, occurrence + 1);
				importId = computeContentHashImportId(contentKey, occurrence);
			}

			if (seenImportIds.has(importId)) continue;
			seenImportIds.add(importId);
			dedupedRows.push({
				...fields,
				stableIndex: dedupedRows.length,
				importId,
			});
		}
	}

	return dedupedRows;
}

function buildMemberAttribution(
	rows: readonly ParsedMonarchRow[],
	warnings: MigrationWarning[],
): MigrationPreviewMemberAttribution[] {
	const countsByKey = new Map<string, { label: string; rowCount: number }>();
	let unassignedCount = 0;

	for (const row of rows) {
		if (!row.owner) {
			unassignedCount += 1;
			continue;
		}
		const key = normalizeKeyPart(row.owner);
		const entry = countsByKey.get(key);
		if (entry) {
			entry.rowCount += 1;
		} else {
			countsByKey.set(key, { label: row.owner, rowCount: 1 });
		}
	}

	if (countsByKey.size === 0) return [];

	const named = [...countsByKey.values()]
		.sort((a, b) => b.rowCount - a.rowCount || a.label.localeCompare(b.label))
		.map(({ label, rowCount }) => ({
			sourceOwner: label,
			label,
			rowCount,
			mappedTo: OWNER_MAPPED_TO_LABEL,
		}));

	const result: MigrationPreviewMemberAttribution[] = [...named];
	if (unassignedCount > 0) {
		result.push({
			sourceOwner: null,
			label: "Unassigned",
			rowCount: unassignedCount,
			mappedTo: OWNER_MAPPED_TO_LABEL,
		});
	}

	const ownerList = named.map(({ label }) => label).join(", ");
	warnings.push({
		code: "monarch_owner_attribution_shared",
		message: `Monarch Owner labels (${ownerList}) will import as Shared under the importing user because a brand-new Migration Import Budget starts with only you.`,
	});

	return result;
}

interface TransferCandidatePair {
	outflowIndex: number;
	inflowIndex: number;
	distance: number;
	minDate: Day;
	maxDate: Day;
	minStableIndex: number;
	maxStableIndex: number;
}

function isTransferRow({ rawCategory, amount }: ParsedMonarchRow): boolean {
	return isMonarchTransferCategory(rawCategory) && amount !== 0;
}

/** Links reciprocal transfer rows. `transactions[i]` must be `rows[i]`'s. */
function pairMonarchTransfers(
	rows: readonly ParsedMonarchRow[],
	transactions: NormalizedTransaction[],
	accountsByRef: ReadonlyMap<string, NormalizedAccount>,
	warnings: MigrationWarning[],
): void {
	const outflowsByAbsAmount = new Map<number, number[]>();
	const inflowsByAbsAmount = new Map<number, number[]>();
	let candidateCount = 0;

	for (let i = 0; i < rows.length; i++) {
		const row = rows[i];
		if (!row || !isTransferRow(row)) continue;
		candidateCount += 1;
		const absAmount = Math.abs(row.amount);
		const bucket = row.amount < 0 ? outflowsByAbsAmount : inflowsByAbsAmount;
		const list = bucket.get(absAmount) ?? [];
		list.push(i);
		bucket.set(absAmount, list);
	}

	const candidatePairs: TransferCandidatePair[] = [];
	for (const [absAmount, outflowIndexes] of outflowsByAbsAmount) {
		const inflowIndexes = inflowsByAbsAmount.get(absAmount);
		if (!inflowIndexes) continue;
		for (const outflowIndex of outflowIndexes) {
			const outTx = transactions[outflowIndex];
			const outRow = rows[outflowIndex];
			if (!outTx || !outRow) continue;
			for (const inflowIndex of inflowIndexes) {
				const inTx = transactions[inflowIndex];
				const inRow = rows[inflowIndex];
				if (!inTx || !inRow) continue;
				if (outTx.accountRef === inTx.accountRef) continue;
				const distance = dayDistance(outRow.date, inRow.date);
				if (distance > MONARCH_TRANSFER_PAIRING_WINDOW_DAYS) continue;
				const [minDate, maxDate] =
					outRow.date <= inRow.date
						? [outRow.date, inRow.date]
						: [inRow.date, outRow.date];
				const [minStableIndex, maxStableIndex] =
					outRow.stableIndex <= inRow.stableIndex
						? [outRow.stableIndex, inRow.stableIndex]
						: [inRow.stableIndex, outRow.stableIndex];
				candidatePairs.push({
					outflowIndex,
					inflowIndex,
					distance,
					minDate,
					maxDate,
					minStableIndex,
					maxStableIndex,
				});
			}
		}
	}

	candidatePairs.sort(
		(a, b) =>
			a.distance - b.distance ||
			a.minDate.localeCompare(b.minDate) ||
			a.maxDate.localeCompare(b.maxDate) ||
			a.minStableIndex - b.minStableIndex ||
			a.maxStableIndex - b.maxStableIndex,
	);

	const pairedIndexes = new Set<number>();

	for (const pair of candidatePairs) {
		if (
			pairedIndexes.has(pair.outflowIndex) ||
			pairedIndexes.has(pair.inflowIndex)
		)
			continue;
		const outTx = transactions[pair.outflowIndex];
		const inTx = transactions[pair.inflowIndex];
		if (!outTx || !inTx) continue;

		pairedIndexes.add(pair.outflowIndex);
		pairedIndexes.add(pair.inflowIndex);

		outTx.transferRef = inTx.ref;
		inTx.transferRef = outTx.ref;

		const outAccount = accountsByRef.get(outTx.accountRef);
		const inAccount = accountsByRef.get(inTx.accountRef);
		if (
			outAccount &&
			inAccount &&
			!isCrossBoundaryTransfer(outAccount, inAccount)
		) {
			outTx.categoryRef = null;
			inTx.categoryRef = null;
		}
	}

	const unpairedCount = candidateCount - pairedIndexes.size;
	if (unpairedCount > 0) {
		warnings.push({
			code: "monarch_unpaired_transfers",
			message: `${unpairedCount} Transfer / Credit Card Payment ${unpairedCount === 1 ? "row could" : "rows could"} not be paired within ±${MONARCH_TRANSFER_PAIRING_WINDOW_DAYS} days and will import as uncategorized.`,
		});
	}
}

/**
 * Which transfer rows the final `transactions` link and which they don't, or
 * null without transfer rows. `transactions[i]` must be `rows[i]`'s.
 */
function summarizeTransferPairing(
	rows: readonly ParsedMonarchRow[],
	transactions: readonly NormalizedTransaction[],
	accountsByRef: ReadonlyMap<string, NormalizedAccount>,
): MigrationPreviewTransferPairing | null {
	const paired: MigrationPreviewPairedTransfer[] = [];
	const unpaired: MigrationPreviewUnpairedTransfer[] = [];
	const indexByRef = new Map(transactions.map(({ ref }, i) => [ref, i]));

	for (const [index, row] of rows.entries()) {
		const tx = transactions[index];
		if (!tx || !isTransferRow(row)) continue;
		const account = accountsByRef.get(tx.accountRef)?.name ?? row.accountName;
		if (tx.transferRef === null) {
			unpaired.push({
				account,
				date: row.date,
				amount: row.amount,
				payee: row.merchant,
				categoryLabel: row.rawCategory ?? "Transfer",
			});
			continue;
		}
		// Each pair is listed once, from its outflow.
		if (row.amount > 0) continue;
		const inIndex = indexByRef.get(tx.transferRef) ?? -1;
		const inRow = rows[inIndex];
		const inTx = transactions[inIndex];
		if (!inRow || !inTx) continue;
		paired.push({
			fromAccount: account,
			toAccount: accountsByRef.get(inTx.accountRef)?.name ?? inRow.accountName,
			outflowDate: row.date,
			inflowDate: inRow.date,
			amount: inRow.amount,
			dayDistance: dayDistance(row.date, inRow.date),
			categoryLabel: row.rawCategory ?? inRow.rawCategory ?? "Transfer",
		});
	}
	if (paired.length === 0 && unpaired.length === 0) return null;

	paired.sort(
		(a, b) =>
			a.outflowDate.localeCompare(b.outflowDate) ||
			a.inflowDate.localeCompare(b.inflowDate) ||
			a.fromAccount.localeCompare(b.fromAccount) ||
			a.toAccount.localeCompare(b.toAccount) ||
			a.amount - b.amount,
	);
	return { paired, unpaired };
}

function capErrors(errors: string[]): string[] {
	if (errors.length <= MAX_REPORTED_ERRORS) return errors;
	return [
		...errors.slice(0, MAX_REPORTED_ERRORS),
		`…and ${errors.length - MAX_REPORTED_ERRORS} more problems.`,
	];
}

function parseMonarchBundle(
	bundle: MonarchBundlePayload,
): MigrationParseResult {
	// Refs, list order, tag colors and which copy of an overlapping row is kept
	// all follow the reading order, so it must not depend on the upload order.
	// Reverse text order reads the newest export first in the usual case: the
	// headers match and Monarch lists the newest rows first.
	const files = bundle.transactionsFiles
		.map((file) => ({ file, key: readingOrderKey(file.contents) }))
		.sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0))
		.map(({ file }) => file);
	if (files.length === 0) {
		return {
			ok: false,
			errors: ["Upload at least one Monarch Transactions CSV file."],
		};
	}

	const errors: string[] = [];
	const warnings: MigrationWarning[] = [];
	const fileRows: MonarchFileRow[][] = [];

	for (const file of files) {
		let rows: string[][];
		try {
			rows = parseCsv(file.contents);
		} catch (error) {
			if (error instanceof ImportServiceError) {
				errors.push(`${file.fileName}: ${error.message}`);
				continue;
			}
			throw error;
		}

		if (rows.length === 0) {
			errors.push(`${file.fileName}: CSV file is empty.`);
			continue;
		}

		const columns = resolveColumns(rows[0] ?? [], file.fileName, errors);
		if (!columns) continue;

		const parsedRows: MonarchFileRow[] = [];
		fileRows.push(parsedRows);

		for (let i = 1; i < rows.length; i++) {
			const row = rows[i] ?? [];
			const rowNumber = i + 1;
			const rawDate = cell(row, columns.date);
			const accountName = cell(row, columns.account);
			const rawAmount = cell(row, columns.amount);

			const date = parseImportDate(rawDate);
			if (!date) {
				errors.push(
					`${file.fileName} row ${rowNumber}: invalid Date "${rawDate}".`,
				);
			}
			if (!accountName) {
				errors.push(`${file.fileName} row ${rowNumber}: missing Account.`);
			}
			const amount = parseImportAmount(rawAmount, MONARCH_CURRENCY);
			if (amount === null) {
				errors.push(
					`${file.fileName} row ${rowNumber}: invalid Amount "${rawAmount}".`,
				);
			}
			if (!date || !accountName || amount === null) continue;

			const merchant = cell(row, columns.merchant) || null;
			const rawCategory = cell(row, columns.category) || null;
			const originalStatement = cell(row, columns.originalStatement) || null;
			const notes = cell(row, columns.notes) || null;
			const tags = parseTagsCell(cell(row, columns.tags));
			const owner = cell(row, columns.owner) || null;
			const isHidden = parseHiddenFlag(cell(row, columns.hidden));

			parsedRows.push({
				id: cell(row, columns.id) || null,
				contentKey: [
					normalizeKeyPart(accountName),
					date,
					String(amount),
					normalizeKeyPart(merchant),
					normalizeKeyPart(originalStatement),
					normalizeKeyPart(notes),
					normalizeKeyPart(rawCategory),
				].join("\u0000"),
				date,
				accountName,
				amount,
				merchant,
				rawCategory,
				originalStatement,
				notes,
				tags,
				owner,
				isHidden,
			});
		}
	}

	const dedupedRows = dedupeMonarchRows(fileRows);
	const budget = bundle.budgetFile
		? parseMonarchBudgetCsv(bundle.budgetFile, errors, warnings)
		: null;
	const balances = bundle.balanceHistoryFile
		? parseMonarchBalanceHistoryCsv(
				bundle.balanceHistoryFile,
				[
					...new Map(
						dedupedRows.map(({ accountName }) => [
							normalizeKeyPart(accountName),
							accountName,
						]),
					).values(),
				],
				errors,
				warnings,
			)
		: null;

	if (errors.length > 0) {
		return { ok: false, errors: capErrors(errors) };
	}

	if (dedupedRows.length === 0) {
		return {
			ok: false,
			errors: ["No transactions found in the uploaded Monarch CSV files."],
		};
	}

	const { overrides } = bundle;
	const accountTypes = new Map(Object.entries(overrides?.accountTypes ?? {}));
	const groupKinds = new Map(Object.entries(overrides?.groupKinds ?? {}));
	const flexBuckets = new Map(Object.entries(overrides?.flexBuckets ?? {}));

	// Preview overrides name accounts, groups and Categories by ref, so refs
	// come from names and can't depend on file order.
	const accounts: NormalizedAccount[] = [];
	const accountRefs = new Set<string>();
	const ensureAccount = (name: string): string => {
		const ref = `account:${normalizeKeyPart(name)}`;
		if (accountRefs.has(ref)) return ref;
		accountRefs.add(ref);
		accounts.push({
			ref,
			name,
			...monarchAccountClassification(
				accountTypes.get(ref) ?? defaultMonarchAccountType(name),
			),
			closed: false,
			notes: null,
			sortOrder: accounts.length,
			sourceBalance: null,
		});
		return ref;
	};

	const categoryGroups: NormalizedCategoryGroup[] = [];
	const groupsByRef = new Map<string, NormalizedCategoryGroup>();
	const ensureGroup = (
		name: string,
		kind: PlanningGroupKind,
		sortOrder: number,
	): string => {
		const ref = `group:${normalizeKeyPart(name)}`;
		if (groupsByRef.has(ref)) return ref;
		const group: NormalizedCategoryGroup = {
			ref,
			name,
			kind: groupKinds.get(ref) ?? kind,
			sortOrder,
			isHidden: false,
			budgetingScope: BUDGETING_SCOPE_NOT_CONFIGURED,
			flexBucket: FLEX_BUCKET_NOT_CONFIGURED,
			rollover: { ...ROLLOVER_NOT_CONFIGURED },
		};
		groupsByRef.set(ref, group);
		categoryGroups.push(group);
		return ref;
	};

	const categories: NormalizedCategory[] = [];
	const categoryCountByGroup = new Map<string, number>();
	const addCategory = (name: string, groupRef: string): string => {
		const sortOrder = categoryCountByGroup.get(groupRef) ?? 0;
		categoryCountByGroup.set(groupRef, sortOrder + 1);
		const ref = `category:${JSON.stringify([groupRef, normalizeKeyPart(name)])}`;
		const group = groupsByRef.get(groupRef);
		const flexBucket =
			(group && isForecastExpenseGroup(group.kind)
				? flexBuckets.get(ref)
				: undefined) ?? FLEX_BUCKET_NOT_CONFIGURED;
		categories.push({
			ref,
			groupRef,
			name,
			sortOrder,
			isHidden: false,
			notes: null,
			flexBucket,
			rollover: rolloverForBucket(flexBucket),
			linkedAccountRef: null,
		});
		return ref;
	};

	/** The Category a transaction's Category name attaches to. */
	const categoryRefByKey = new Map<string, string>();
	const plannedEntries: NormalizedPlannedEntry[] = [];
	const repeatedNames = new Map<string, string>();
	for (const [sortOrder, group] of (budget?.groups ?? []).entries()) {
		const groupRef = ensureGroup(group.name, group.kind, sortOrder);
		for (const { name, planned } of group.categories) {
			const categoryRef = addCategory(name, groupRef);
			const key = normalizeKeyPart(name);
			if (categoryRefByKey.has(key)) repeatedNames.set(key, name);
			else categoryRefByKey.set(key, categoryRef);
			for (const { month, amount } of planned) {
				plannedEntries.push({
					target: { kind: "category", categoryRef },
					entryKind: month === budget?.latestMonth ? "from" : "month",
					month,
					amount,
				});
			}
		}
	}
	if (repeatedNames.size > 0) {
		warnings.push({
			code: "monarch_budget_repeated_categories",
			message: `The Budget CSV has these Categories in more than one Category Group: ${[...repeatedNames.values()].join(", ")}. Transactions don't name their group, so they attach to the first one listed.`,
		});
	}

	const transactionOnlyCategories: string[] = [];
	const ensureCategory = (name: string): string => {
		const key = normalizeKeyPart(name);
		const existing = categoryRefByKey.get(key);
		if (existing) return existing;
		let groupRef: string;
		if (budget) {
			transactionOnlyCategories.push(name);
			groupRef = ensureGroup(
				EXPENSE_GROUP_NAME,
				"expense",
				budget.groups.length,
			);
		} else {
			groupRef = isRecognizedIncomeName(name)
				? ensureGroup(INCOME_GROUP_NAME, "income", 0)
				: ensureGroup(EXPENSE_GROUP_NAME, "expense", 1);
		}
		const ref = addCategory(name, groupRef);
		categoryRefByKey.set(key, ref);
		return ref;
	};

	let budgetTransferRows = 0;
	const transactionCategoryRef = (name: string | null): string | null => {
		if (!name || isMonarchTransferCategory(name)) return null;
		const key = normalizeKeyPart(name);
		if (budget?.transferCategoryKeys.has(key) && !categoryRefByKey.has(key)) {
			budgetTransferRows += 1;
			return null;
		}
		return ensureCategory(name);
	};

	const payees: NormalizedPayee[] = [];
	const payeeRefByFolded = new Map<string, string>();
	const ensurePayee = (name: string | null): string | null => {
		if (!name) return null;
		const folded = foldPayeeName(name);
		if (!folded) return null;
		const existing = payeeRefByFolded.get(folded);
		if (existing) return existing;
		const ref = `payee-${payees.length + 1}`;
		payeeRefByFolded.set(folded, ref);
		payees.push({
			ref,
			name,
			autoCategoryRef: null,
			autoCategoryMode: "auto_learn",
			isHidden: false,
		});
		return ref;
	};

	const tags: NormalizedTag[] = [];
	const tagRefByKey = new Map<string, string>();
	const ensureTag = (name: string): string => {
		const key = normalizeKeyPart(name);
		const existing = tagRefByKey.get(key);
		if (existing) return existing;
		const index = tags.length;
		const ref = `tag-${index + 1}`;
		tagRefByKey.set(key, ref);
		tags.push({
			ref,
			name,
			color: TAG_COLORS[index % TAG_COLORS.length],
			isArchived: false,
			sortOrder: index,
		});
		return ref;
	};

	const transactions: NormalizedTransaction[] = dedupedRows.map(
		(row, index) => ({
			...IMPORTED_ENTRY_DEFAULTS,
			ref: `tx-${index + 1}`,
			accountRef: ensureAccount(row.accountName),
			date: row.date,
			amount: row.amount,
			payeeRef: ensurePayee(row.merchant),
			categoryRef: transactionCategoryRef(row.rawCategory),
			memo: row.notes,
			originalStatement: row.originalStatement,
			isHidden: row.isHidden,
			entryKind: "normal",
			importId: row.importId,
			tagRefs: row.tags.map(ensureTag),
			splits: [],
		}),
	);
	const balanceSnapshots: NormalizedBalanceSnapshot[] = (balances ?? []).map(
		({ accountName, date, balance }) => ({
			accountRef: ensureAccount(accountName),
			date,
			balance,
			source: "migration",
			createdAt: null,
		}),
	);

	if (budgetTransferRows > 0) {
		warnings.push({
			code: "monarch_budget_transfer_transactions",
			message: `${budgetTransferRows} ${budgetTransferRows === 1 ? "transaction" : "transactions"} in the Budget CSV's Transfers Categories will import as uncategorized.`,
		});
	}
	if (transactionOnlyCategories.length > 0) {
		warnings.push({
			code: "monarch_transaction_only_categories",
			message: `${transactionOnlyCategories.length === 1 ? "This Category isn't" : "These Categories aren't"} in the Budget CSV, so ${transactionOnlyCategories.length === 1 ? "it goes" : "they go"} in the "${EXPENSE_GROUP_NAME}" Category Group without Planned amounts: ${transactionOnlyCategories.join(", ")}.`,
		});
	}

	const accountsByRef = new Map(accounts.map((a) => [a.ref, a]));
	pairMonarchTransfers(dedupedRows, transactions, accountsByRef, warnings);
	const memberAttribution = buildMemberAttribution(dedupedRows, warnings);

	const transactionsByAccount = groupBy(transactions, (t) => t.accountRef);
	const snapshotsByAccount = groupBy(balanceSnapshots, (s) => s.accountRef);
	const currentBalances = new Map(
		Object.entries(overrides?.currentBalances ?? {}),
	);
	const accountMetadata = new Map<string, MigrationAccountPreviewMetadata>();
	for (const account of accounts) {
		const { opening, latestSnapshot, anchoredBalance } = anchorOpeningBalance(
			transactionsByAccount.get(account.ref) ?? [],
			snapshotsByAccount.get(account.ref) ?? [],
			currentBalances.get(account.ref),
		);
		account.sourceBalance = anchoredBalance;
		accountMetadata.set(account.ref, {
			sourceAccountType: null,
			canOverrideAsCreditCard: false,
			openingAnchor: { latestSnapshot, opening },
		});
		if (!opening) continue;
		if (!isValidMinor(opening.amount)) {
			errors.push(`${account.name}: the Starting Balance is too large.`);
			continue;
		}
		transactions.push({
			...IMPORTED_ENTRY_DEFAULTS,
			ref: `opening:${account.ref}`,
			accountRef: account.ref,
			date: opening.date,
			amount: opening.amount,
			payeeRef: ensurePayee(SYSTEM_PAYEE_NAMES.startingBalance),
			categoryRef: null,
			memo: null,
			originalStatement: null,
			isHidden: false,
			entryKind: "opening",
			importId: null,
			tagRefs: [],
			splits: [],
		});
	}
	if (errors.length > 0) return { ok: false, errors: capErrors(errors) };

	const forecast: NormalizedBudgetImport = {
		budget: {
			name: DEFAULT_BUDGET_NAME,
			currency: MONARCH_CURRENCY,
			mode: "forecast",
			timezone: DEFAULT_TIMEZONE,
			referenceMonthlyIncome: null,
			forecastLayout: "category",
			flexLayoutInitialized: false,
			flexBudgetRollover: { ...ROLLOVER_NOT_CONFIGURED },
		},
		accounts,
		categoryGroups,
		categories,
		payees,
		tags,
		transactions,
		assignments: [],
		plannedEntries,
		rolloverMoves: [],
		rolloverResets: [],
		targets: [],
		targetSnoozes: [],
		scheduledTransactions: [],
		balanceSnapshots,
		investmentHoldings: [],
		investmentTransactions: [],
		syncedTransactionTombstones: [],
		transactionRules: [],
		focusedViews: [],
		importMappings: [],
	};
	const { data, warnings: modeWarnings } =
		overrides?.targetMode === "zero_based"
			? convertMonarchToZeroBased(forecast)
			: { data: forecast, warnings: [] };

	return {
		ok: true,
		data,
		warnings: [...modeWarnings, ...warnings],
		sourceFormat: null,
		previewMetadata: {
			accounts: accountMetadata,
			memberAttribution,
			transferPairing: summarizeTransferPairing(
				dedupedRows,
				data.transactions,
				accountsByRef,
			),
		},
	};
}

/**
 * Parses a multi-file Monarch Money CSV bundle into a `NormalizedBudgetImport`,
 * in **Forecast Mode** unless `overrides.targetMode` says otherwise. With a
 * Budget CSV, that file defines the **Category Groups** and **Planned** amounts,
 * and transactions attach to its Categories by name. A Balance History CSV adds
 * **Account Balance Snapshots**, and accounts anchored to a known balance get an
 * `opening` entry. Preview and Commit both stage through here, so every override
 * Preview shows is what Commit writes.
 */
export const monarchCsvAdapter: MigrationSourceAdapter<"monarch"> = {
	id: "monarch",
	load: ({ bundle }) => parseMonarchBundle(bundle),
};

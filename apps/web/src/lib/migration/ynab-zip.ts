import { inflateRawSync } from "node:zlib";
import {
	type AccountType,
	type Day,
	type EntryKind,
	foldPayeeName,
	isValidDay,
	isValidMonth,
	isValidTagColor,
	type Minor,
	type Month,
} from "@/lib/contracts/common";
import {
	BUDGETING_SCOPE_NOT_CONFIGURED,
	FLEX_BUCKET_NOT_CONFIGURED,
	ROLLOVER_NOT_CONFIGURED,
} from "@/lib/contracts/forecast";
import type {
	MigrationWarning,
	YnabZipSourceInput,
} from "@/lib/contracts/migration";
import { isSupportedCurrency } from "@/lib/currency";
import {
	parseImportAmount,
	parseImportDate,
} from "@/lib/services/import-service";
import type {
	NormalizedAccount,
	NormalizedAssignment,
	NormalizedBudgetImport,
	NormalizedCategory,
	NormalizedCategoryGroup,
	NormalizedPayee,
	NormalizedSplit,
	NormalizedTransaction,
} from "./normalized-import";
import type {
	MigrationAccountPreviewMetadata,
	MigrationParseResult,
} from "./source-adapter";
import {
	createYnabFlagTagRegistry,
	extractYnabTransferAccountName,
	isYnabInternalMasterGroup,
	isYnabReadyToAssignCategory,
	isYnabReadyToAssignCategoryPair,
	isYnabTransferPayeeName,
	mapYnabClearedState,
	normalizeYnabText,
	type YnabFlagTagRegistry,
} from "./ynab-shared";

export const MAX_ZIP_ENTRIES = 256;
export const MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES = 32 * 1024 * 1024;
export const MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;
const MAX_PARSE_ERRORS = 20;

const SPLIT_PLACEHOLDER_CATEGORY_RE = /^split\s*\(multiple categories\)/i;

const ZIP_EOCD_SIGNATURE = 0x06054b50;
const ZIP_CD_SIGNATURE = 0x02014b50;
const ZIP_LFH_SIGNATURE = 0x04034b50;
const ZIP_METHOD_STORE = 0;
const ZIP_METHOD_DEFLATE = 8;

const CRC32_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let i = 0; i < 256; i++) {
		let c = i;
		for (let j = 0; j < 8; j++) {
			c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		table[i] = c >>> 0;
	}
	return table;
})();

function computeCrc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (let i = 0; i < bytes.length; i++) {
		crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

class ZipArchiveError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ZipArchiveError";
	}
}

interface ExtractedZipEntry {
	name: string;
	bytes: Uint8Array;
}

function decodeBase64Zip(rawBase64: string): Uint8Array {
	const cleaned = rawBase64.replace(/\s+/g, "");
	if (
		cleaned.length === 0 ||
		cleaned.length % 4 !== 0 ||
		!/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned)
	) {
		throw new ZipArchiveError(
			"The uploaded file is not a valid base64-encoded ZIP archive.",
		);
	}
	return Uint8Array.from(Buffer.from(cleaned, "base64"));
}

function validateZipEntryPath(name: string): void {
	if (!name || name.includes("\0")) {
		throw new ZipArchiveError(
			"The ZIP archive contains an unsafe or invalid entry path.",
		);
	}
	if (
		name.startsWith("/") ||
		name.startsWith("\\") ||
		/^[a-zA-Z]:/.test(name)
	) {
		throw new ZipArchiveError(
			`The ZIP archive contains an unsafe absolute path ("${name}").`,
		);
	}
	const segments = name.replace(/\\/g, "/").split("/");
	if (segments.some((segment) => segment === "..")) {
		throw new ZipArchiveError(
			`The ZIP archive contains an unsafe path traversal entry ("${name}").`,
		);
	}
}

function findEndOfCentralDirectory(bytes: Uint8Array, view: DataView): number {
	if (bytes.byteLength < 22) {
		throw new ZipArchiveError("The uploaded file is not a valid ZIP archive.");
	}
	const minOffset = Math.max(0, bytes.byteLength - 22 - 65535);
	for (let offset = bytes.byteLength - 22; offset >= minOffset; offset--) {
		if (view.getUint32(offset, true) !== ZIP_EOCD_SIGNATURE) continue;
		const commentLength = view.getUint16(offset + 20, true);
		if (offset + 22 + commentLength === bytes.byteLength) {
			return offset;
		}
	}
	throw new ZipArchiveError(
		"The uploaded file is not a valid ZIP archive (missing End of Central Directory).",
	);
}

/**
 * Safely extracts file entries from a PKZIP archive in memory. Supports STORE
 * (method 0) and DEFLATE (method 8) via `node:zlib` with strict bounds,
 * zip-slip rejection, CRC-32 verification, and bounded decompressed output size.
 */
function extractZipEntries(bytes: Uint8Array): ExtractedZipEntry[] {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const eocdOffset = findEndOfCentralDirectory(bytes, view);

	const diskNumber = view.getUint16(eocdOffset + 4, true);
	const cdStartDisk = view.getUint16(eocdOffset + 6, true);
	const entriesOnDisk = view.getUint16(eocdOffset + 8, true);
	const totalEntries = view.getUint16(eocdOffset + 10, true);
	const cdSize = view.getUint32(eocdOffset + 12, true);
	const cdOffset = view.getUint32(eocdOffset + 16, true);

	if (diskNumber !== 0 || cdStartDisk !== 0 || entriesOnDisk !== totalEntries) {
		throw new ZipArchiveError("Multi-disk ZIP archives are not supported.");
	}
	if (
		totalEntries === 0xffff ||
		cdSize === 0xffffffff ||
		cdOffset === 0xffffffff
	) {
		throw new ZipArchiveError("ZIP64 archives are not supported.");
	}
	if (totalEntries > MAX_ZIP_ENTRIES) {
		throw new ZipArchiveError(
			`The ZIP archive contains too many entries (maximum ${MAX_ZIP_ENTRIES}).`,
		);
	}
	if (cdOffset + cdSize > eocdOffset) {
		throw new ZipArchiveError(
			"The ZIP archive is corrupted (central directory exceeds archive bounds).",
		);
	}

	const nameDecoder = new TextDecoder("utf-8", { fatal: false });
	const entries: ExtractedZipEntry[] = [];
	let cursor = cdOffset;
	let declaredTotalUncompressed = 0;
	let actualTotalUncompressed = 0;

	for (let i = 0; i < totalEntries; i++) {
		if (cursor + 46 > cdOffset + cdSize) {
			throw new ZipArchiveError(
				"The ZIP archive is corrupted (truncated central directory header).",
			);
		}
		if (view.getUint32(cursor, true) !== ZIP_CD_SIGNATURE) {
			throw new ZipArchiveError(
				"The ZIP archive is corrupted (invalid central directory signature).",
			);
		}

		const flags = view.getUint16(cursor + 8, true);
		const method = view.getUint16(cursor + 10, true);
		const expectedCrc = view.getUint32(cursor + 16, true);
		const compressedSize = view.getUint32(cursor + 20, true);
		const uncompressedSize = view.getUint32(cursor + 24, true);
		const nameLength = view.getUint16(cursor + 28, true);
		const extraLength = view.getUint16(cursor + 30, true);
		const commentLength = view.getUint16(cursor + 32, true);
		const localHeaderOffset = view.getUint32(cursor + 42, true);

		const headerEnd = cursor + 46 + nameLength + extraLength + commentLength;
		if (headerEnd > cdOffset + cdSize) {
			throw new ZipArchiveError(
				"The ZIP archive is corrupted (central directory entry exceeds bounds).",
			);
		}

		const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
		const name = nameDecoder.decode(nameBytes);
		validateZipEntryPath(name);
		cursor = headerEnd;

		if ((flags & 0x01) !== 0) {
			throw new ZipArchiveError(
				"Encrypted or password-protected ZIP archives are not supported.",
			);
		}

		const isDirectory = name.endsWith("/") || name.endsWith("\\");
		if (isDirectory) {
			if (uncompressedSize > 0) {
				throw new ZipArchiveError(
					`The ZIP archive is corrupted (directory entry "${name}" declares non-empty data).`,
				);
			}
			continue;
		}

		if (uncompressedSize > MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES) {
			throw new ZipArchiveError(
				`ZIP entry "${name}" exceeds the maximum decompressed size limit.`,
			);
		}
		declaredTotalUncompressed += uncompressedSize;
		if (declaredTotalUncompressed > MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES) {
			throw new ZipArchiveError(
				"The ZIP archive exceeds the maximum total decompressed size limit.",
			);
		}

		if (localHeaderOffset + 30 > cdOffset) {
			throw new ZipArchiveError(
				"The ZIP archive is corrupted (local file header exceeds bounds).",
			);
		}
		if (view.getUint32(localHeaderOffset, true) !== ZIP_LFH_SIGNATURE) {
			throw new ZipArchiveError(
				"The ZIP archive is corrupted (invalid local file header signature).",
			);
		}

		const localNameLen = view.getUint16(localHeaderOffset + 26, true);
		const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
		const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
		const dataEnd = dataStart + compressedSize;
		if (dataStart > cdOffset || dataEnd > cdOffset) {
			throw new ZipArchiveError(
				"The ZIP archive is corrupted (compressed entry data exceeds bounds).",
			);
		}

		const compressedSlice = bytes.subarray(dataStart, dataEnd);
		const remainingBudget =
			MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES - actualTotalUncompressed;
		const entryCap = Math.min(
			MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES,
			remainingBudget,
		);

		let content: Uint8Array;
		if (method === ZIP_METHOD_STORE) {
			if (compressedSize !== uncompressedSize) {
				throw new ZipArchiveError(
					`The ZIP archive is corrupted (size mismatch on stored entry "${name}").`,
				);
			}
			if (compressedSlice.byteLength > entryCap) {
				throw new ZipArchiveError(
					"The ZIP archive exceeds the maximum total decompressed size limit.",
				);
			}
			content = compressedSlice;
		} else if (method === ZIP_METHOD_DEFLATE) {
			try {
				const inflated = inflateRawSync(compressedSlice, {
					maxOutputLength: entryCap,
				});
				content = new Uint8Array(
					inflated.buffer,
					inflated.byteOffset,
					inflated.byteLength,
				);
			} catch (error) {
				const code =
					error && typeof error === "object" && "code" in error
						? String((error as { code?: unknown }).code)
						: "";
				if (code === "ERR_BUFFER_TOO_LARGE") {
					throw new ZipArchiveError(
						"The ZIP archive exceeds the maximum decompressed size limit.",
					);
				}
				throw new ZipArchiveError(
					`Could not decompress ZIP entry "${name}". The archive may be corrupted.`,
				);
			}
			if (content.byteLength !== uncompressedSize) {
				throw new ZipArchiveError(
					`The ZIP archive is corrupted (decompressed size mismatch on "${name}").`,
				);
			}
		} else {
			throw new ZipArchiveError(
				`Unsupported ZIP compression method (${method}) on entry "${name}".`,
			);
		}

		actualTotalUncompressed += content.byteLength;
		if (actualTotalUncompressed > MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES) {
			throw new ZipArchiveError(
				"The ZIP archive exceeds the maximum total decompressed size limit.",
			);
		}

		if (computeCrc32(content) !== expectedCrc) {
			throw new ZipArchiveError(
				`The ZIP archive is corrupted (CRC-32 checksum mismatch on "${name}").`,
			);
		}

		entries.push({ name, bytes: content });
	}

	return entries;
}

function getBasename(entryPath: string): string {
	const normalized = entryPath.replace(/\\/g, "/");
	const idx = normalized.lastIndexOf("/");
	return idx === -1 ? normalized : normalized.slice(idx + 1);
}

function isIgnoredMetadataEntry(entryPath: string): boolean {
	const normalized = entryPath.replace(/\\/g, "/");
	if (normalized.startsWith("__MACOSX/") || normalized.includes("/__MACOSX/")) {
		return true;
	}
	const base = getBasename(normalized);
	return base.startsWith("._") || base === ".DS_Store";
}

function locateYnabZipFiles(entries: ExtractedZipEntry[]): {
	planEntry: ExtractedZipEntry | null;
	registerEntry: ExtractedZipEntry | null;
	errors: string[];
} {
	const tabularEntries = entries.filter((entry) => {
		if (isIgnoredMetadataEntry(entry.name)) return false;
		const base = getBasename(entry.name);
		return /\.(?:csv|tsv)$/i.test(base);
	});

	const isRegisterSuffix = (entry: ExtractedZipEntry) =>
		/(?:^|[\s_-])register\.(?:csv|tsv)$/i.test(getBasename(entry.name));
	const isPlanSuffix = (entry: ExtractedZipEntry) =>
		/(?:^|[\s_-])(?:plan|budget)\.(?:csv|tsv)$/i.test(getBasename(entry.name));

	let registerCandidates = tabularEntries.filter(isRegisterSuffix);
	let planCandidates = tabularEntries.filter(
		(entry) => !registerCandidates.includes(entry) && isPlanSuffix(entry),
	);

	if (registerCandidates.length === 0) {
		registerCandidates = tabularEntries.filter(
			(entry) =>
				!planCandidates.includes(entry) &&
				/register/i.test(getBasename(entry.name)),
		);
	}
	if (planCandidates.length === 0) {
		planCandidates = tabularEntries.filter(
			(entry) =>
				!registerCandidates.includes(entry) &&
				/(?:plan|budget)/i.test(getBasename(entry.name)),
		);
	}

	const errors: string[] = [];
	if (planCandidates.length === 0) {
		errors.push(
			"The ZIP archive is missing a YNAB Plan file (*Plan*.csv or *Budget*.csv).",
		);
	} else if (planCandidates.length > 1) {
		errors.push(
			`The ZIP archive contains multiple Plan files (${planCandidates.map((e) => getBasename(e.name)).join(", ")}). Include only one Plan file.`,
		);
	}

	if (registerCandidates.length === 0) {
		errors.push(
			"The ZIP archive is missing a YNAB Register file (*Register*.csv or *Register*.tsv).",
		);
	} else if (registerCandidates.length > 1) {
		errors.push(
			`The ZIP archive contains multiple Register files (${registerCandidates.map((e) => getBasename(e.name)).join(", ")}). Include only one Register file.`,
		);
	}

	return {
		planEntry: planCandidates.length === 1 ? planCandidates[0] : null,
		registerEntry:
			registerCandidates.length === 1 ? registerCandidates[0] : null,
		errors,
	};
}

function decodeUtf8TextEntry(
	entry: ExtractedZipEntry,
	label: string,
): { ok: true; text: string } | { ok: false; error: string } {
	if (entry.bytes.includes(0)) {
		return {
			ok: false,
			error: `${label} ("${getBasename(entry.name)}") contains binary data and cannot be read as CSV/TSV.`,
		};
	}
	try {
		const text = new TextDecoder("utf-8", { fatal: true }).decode(entry.bytes);
		return { ok: true, text };
	} catch {
		return {
			ok: false,
			error: `${label} ("${getBasename(entry.name)}") is not valid UTF-8 text.`,
		};
	}
}

function detectDelimiter(text: string, fileName: string): "," | "\t" {
	if (/\.tsv$/i.test(fileName)) return "\t";
	const stripped = text.startsWith("\uFEFF") ? text.slice(1) : text;
	let inQuotes = false;
	let commas = 0;
	let tabs = 0;
	let sawNonWhitespace = false;

	for (let i = 0; i < stripped.length; i++) {
		const ch = stripped[i];
		if (inQuotes) {
			if (ch === '"') {
				if (stripped[i + 1] === '"') {
					i++;
				} else {
					inQuotes = false;
				}
			}
			continue;
		}
		if (ch === '"') {
			inQuotes = true;
			sawNonWhitespace = true;
		} else if (ch === "\r" || ch === "\n") {
			if (sawNonWhitespace) break;
		} else if (ch === ",") {
			commas++;
			sawNonWhitespace = true;
		} else if (ch === "\t") {
			tabs++;
			sawNonWhitespace = true;
		} else if (ch.trim().length > 0) {
			sawNonWhitespace = true;
		}
	}

	return tabs > 0 && tabs >= commas ? "\t" : ",";
}

/**
 * RFC 4180 delimited text parser supporting both comma (CSV) and tab (TSV)
 * delimiters, UTF-8 BOM, quoted fields, escaped quotes, and embedded newlines.
 */
function parseDelimitedRows(
	contents: string,
	delimiter: "," | "\t",
	label: string,
): { ok: true; rows: string[][] } | { ok: false; error: string } {
	const text = contents.startsWith("\uFEFF") ? contents.slice(1) : contents;
	const rows: string[][] = [];
	let currentRow: string[] = [];
	let field = "";
	let inQuotes = false;
	let closedQuote = false;

	const finalizeRow = () => {
		currentRow.push(field);
		field = "";
		closedQuote = false;
		const isBlank =
			currentRow.length === 1 && currentRow[0].trim().length === 0;
		if (!isBlank) {
			rows.push(currentRow);
		}
		currentRow = [];
	};

	for (let i = 0; i < text.length; i++) {
		const ch = text[i];

		if (inQuotes) {
			if (ch === '"') {
				if (text[i + 1] === '"') {
					field += '"';
					i++;
				} else {
					inQuotes = false;
					closedQuote = true;
				}
			} else {
				field += ch;
			}
			continue;
		}

		if (closedQuote) {
			if (ch === delimiter) {
				currentRow.push(field);
				field = "";
				closedQuote = false;
			} else if (ch === "\r" || ch === "\n") {
				if (ch === "\r" && text[i + 1] === "\n") {
					i++;
				}
				finalizeRow();
			} else {
				return {
					ok: false,
					error: `${label} has malformed CSV/TSV syntax: unexpected character after closing quote.`,
				};
			}
			continue;
		}

		if (ch === '"') {
			if (field.length === 0) {
				inQuotes = true;
			} else {
				return {
					ok: false,
					error: `${label} has malformed CSV/TSV syntax: unexpected quote in unquoted field.`,
				};
			}
		} else if (ch === delimiter) {
			currentRow.push(field);
			field = "";
		} else if (ch === "\r" || ch === "\n") {
			if (ch === "\r" && text[i + 1] === "\n") {
				i++;
			}
			finalizeRow();
		} else {
			field += ch;
		}
	}

	if (inQuotes) {
		return {
			ok: false,
			error: `${label} has malformed CSV/TSV syntax: unterminated quoted field.`,
		};
	}

	if (field.length > 0 || currentRow.length > 0 || closedQuote) {
		finalizeRow();
	}

	return { ok: true, rows };
}

function normalizeHeaderName(header: string): string {
	return header
		.replace(/^\uFEFF/, "")
		.trim()
		.toLowerCase()
		.replace(/\s*\/\s*/g, "/")
		.replace(/[_-]+/g, " ")
		.replace(/\s+/g, " ");
}

function buildHeaderIndex(headers: string[]): Map<string, number> {
	const map = new Map<string, number>();
	headers.forEach((raw, index) => {
		const norm = normalizeHeaderName(raw);
		if (norm && !map.has(norm)) {
			map.set(norm, index);
		}
	});
	return map;
}

function findColumnIndex(
	headerIndex: ReadonlyMap<string, number>,
	candidates: readonly string[],
): number | undefined {
	for (const candidate of candidates) {
		const idx = headerIndex.get(candidate);
		if (idx !== undefined) return idx;
	}
	return undefined;
}

function getCell(row: readonly string[], index: number | undefined): string {
	if (index === undefined) return "";
	return (row[index] ?? "").trim();
}

const MONTH_NAME_MAP: Record<string, string> = {
	jan: "01",
	january: "01",
	feb: "02",
	february: "02",
	mar: "03",
	march: "03",
	apr: "04",
	april: "04",
	may: "05",
	jun: "06",
	june: "06",
	jul: "07",
	july: "07",
	aug: "08",
	august: "08",
	sep: "09",
	sept: "09",
	september: "09",
	oct: "10",
	october: "10",
	nov: "11",
	november: "11",
	dec: "12",
	december: "12",
};

function parseYnabPlanMonth(raw: string): Month | null {
	const value = raw.trim();
	if (!value) return null;

	// YYYY-MM or YYYY-MM-DD (or YYYY/MM)
	const isoMatch = /^(\d{4})[-/](\d{1,2})(?:[-/]\d{1,2})?$/.exec(value);
	if (isoMatch) {
		const candidate = `${isoMatch[1]}-${isoMatch[2].padStart(2, "0")}`;
		return isValidMonth(candidate) ? candidate : null;
	}

	// Mar 2026, March 2026, Mar-2026, Mar. 2026
	const wordYearMatch = /^([A-Za-z]+)\.?\s*[-\s]\s*(\d{4})$/.exec(value);
	if (wordYearMatch) {
		const monthNum = MONTH_NAME_MAP[wordYearMatch[1].toLowerCase()];
		if (monthNum) {
			const candidate = `${wordYearMatch[2]}-${monthNum}`;
			return isValidMonth(candidate) ? candidate : null;
		}
	}

	// 2026 Mar
	const yearWordMatch = /^(\d{4})\s*[-\s]\s*([A-Za-z]+)\.?$/.exec(value);
	if (yearWordMatch) {
		const monthNum = MONTH_NAME_MAP[yearWordMatch[2].toLowerCase()];
		if (monthNum) {
			const candidate = `${yearWordMatch[1]}-${monthNum}`;
			return isValidMonth(candidate) ? candidate : null;
		}
	}

	// MM/YYYY
	const mmYyyyMatch = /^(\d{1,2})[-/](\d{4})$/.exec(value);
	if (mmYyyyMatch) {
		const candidate = `${mmYyyyMatch[2]}-${mmYyyyMatch[1].padStart(2, "0")}`;
		return isValidMonth(candidate) ? candidate : null;
	}

	return null;
}

const MULTI_CHAR_CURRENCY_SYMBOLS: ReadonlyArray<[RegExp, string]> = [
	[/(?:^|[\s(+-])CA\$/i, "CAD"],
	[/(?:^|[\s(+-])C\$/i, "CAD"],
	[/(?:^|[\s(+-])AU?\$/i, "AUD"],
	[/(?:^|[\s(+-])NZ\$/i, "NZD"],
	[/(?:^|[\s(+-])HK\$/i, "HKD"],
	[/(?:^|[\s(+-])SG?\$/i, "SGD"],
	[/(?:^|[\s(+-])MX\$/i, "MXN"],
	[/(?:^|[\s(+-])R\$/i, "BRL"],
	[/(?:^|[\s(+-])NT\$/i, "TWD"],
	[/(?:^|[\s(+-])US\$/i, "USD"],
	[/(?:^|[\s(+-])CN¥/i, "CNY"],
	[/(?:^|[\s(+-])(?:SFr\.?|Fr\.)(?=\s|\d)/i, "CHF"],
	[/(?:^|[\s\d])zł(?=$|[\s)])/i, "PLN"],
	[/(?:^|[\s\d])Kč(?=$|[\s)])/i, "CZK"],
	[/(?:^|[\s\d])Ft(?=$|[\s)])/i, "HUF"],
	[/(?:^|[\s(+-])Rp(?=\s|\d)/i, "IDR"],
	[/(?:^|[\s(+-])RM(?=\s|\d)/i, "MYR"],
	[/(?:^|[\s\d])lei(?=$|[\s)])/i, "RON"],
	[/(?:^|[\s\d])TL(?=$|[\s)])/, "TRY"],
	[/(?:^|[\s\d])грн\.?(?=$|[\s)])/i, "UAH"],
	[/(?:^|[\s(+-])Rs\.?(?=\s|\d)/i, "INR"],
	[/(?:^|[\s(+-])Php(?=\s|\d)/i, "PHP"],
	[/(?:^|[\s\d(+-])kr\.?(?=$|[\s\d)])/i, "SEK"],
];

const SINGLE_CHAR_CURRENCY_SYMBOLS: ReadonlyArray<[string, string]> = [
	["€", "EUR"],
	["£", "GBP"],
	["¥", "JPY"],
	["₹", "INR"],
	["₩", "KRW"],
	["₪", "ILS"],
	["₱", "PHP"],
	["฿", "THB"],
	["₫", "VND"],
	["₺", "TRY"],
	["₴", "UAH"],
	["$", "USD"],
];

function detectCurrencyInAmount(raw: string): string | null {
	const value = raw.replace(/[\u200E\u200F\u061C]/g, "").trim();
	if (!value) return null;

	// Explicit ISO 4217 code at start or end (e.g. "EUR 100.00", "100.00 CAD")
	const prefixIso = /^[(-+]?\s*([A-Z]{3})(?=[\s+-]|\d|\p{Sc})/u.exec(value);
	if (prefixIso && isSupportedCurrency(prefixIso[1])) {
		return prefixIso[1];
	}
	const suffixIso = /(?:[\s\u00A0\u202F]|(?<=\d))([A-Z]{3})\)?$/.exec(value);
	if (suffixIso && isSupportedCurrency(suffixIso[1])) {
		return suffixIso[1];
	}

	for (const [pattern, code] of MULTI_CHAR_CURRENCY_SYMBOLS) {
		if (pattern.test(value)) return code;
	}
	for (const [symbol, code] of SINGLE_CHAR_CURRENCY_SYMBOLS) {
		if (value.includes(symbol)) return code;
	}
	return null;
}

function inferYnabZipCurrency(sampleAmounts: Iterable<string>): string {
	const counts = new Map<string, number>();
	for (const raw of sampleAmounts) {
		const detected = detectCurrencyInAmount(raw);
		if (!detected) continue;
		counts.set(detected, (counts.get(detected) ?? 0) + 1);
	}
	if (counts.size === 0) return "USD";
	let bestCode = "USD";
	let bestCount = -1;
	for (const [code, count] of counts) {
		if (count > bestCount) {
			bestCode = code;
			bestCount = count;
		}
	}
	return isSupportedCurrency(bestCode) ? bestCode : "USD";
}

function parseYnabAmount(raw: string, currency: string): Minor | null {
	const normalized = raw.replace(/\u2212/g, "-").trim();
	if (!normalized) return 0;
	return parseImportAmount(normalized, currency);
}

function inferBudgetName(planEntryName: string, zipFileName?: string): string {
	const cleanCandidate = (raw: string): string | null => {
		let base = getBasename(raw)
			.replace(/\.(?:zip|csv|tsv)$/i, "")
			.trim();
		base = base
			.replace(/\s*[-–—]\s*(?:plan|budget|register)$/i, "")
			.replace(
				/\s+as\s+of\s+\d{4}-\d{2}-\d{2}(?:\s+\d{2}[-:]\d{2}(?:[-:]\d{2})?)?$/i,
				"",
			)
			.trim();
		if (!base || /^(?:plan|budget|register|ynab|export)$/i.test(base)) {
			return null;
		}
		return base;
	};

	return (
		cleanCandidate(planEntryName) ??
		(zipFileName ? cleanCandidate(zipFileName) : null) ??
		"YNAB Import"
	);
}

function parseCategoryColumns(params: {
	combined: string;
	group: string;
	category: string;
}): { groupName: string; categoryName: string } | null {
	const explicitGroup = params.group.trim();
	const explicitCategory = params.category.trim();
	if (explicitGroup && explicitCategory) {
		return { groupName: explicitGroup, categoryName: explicitCategory };
	}

	const combined = params.combined.trim();
	if (combined) {
		const colonIdx = combined.indexOf(":");
		if (colonIdx !== -1) {
			const groupName = combined.slice(0, colonIdx).trim();
			const categoryName = combined.slice(colonIdx + 1).trim();
			if (groupName && categoryName) {
				return { groupName, categoryName };
			}
		}
		return { groupName: "", categoryName: combined };
	}

	if (explicitCategory) {
		const colonIdx = explicitCategory.indexOf(":");
		if (colonIdx !== -1 && !explicitGroup) {
			const groupName = explicitCategory.slice(0, colonIdx).trim();
			const categoryName = explicitCategory.slice(colonIdx + 1).trim();
			if (groupName && categoryName) {
				return { groupName, categoryName };
			}
		}
		return { groupName: explicitGroup, categoryName: explicitCategory };
	}

	return null;
}

type RegisterDateFormat = "iso_or_mdy" | "dmy";

function detectRegisterDateFormat(
	rawDates: readonly string[],
): RegisterDateFormat {
	for (const raw of rawDates) {
		const value = raw.trim();
		if (!value) continue;
		if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(value)) continue;
		const dotMatch = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(value);
		if (dotMatch) return "dmy";
		const slashOrDash = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(value);
		if (slashOrDash && Number(slashOrDash[1]) > 12) {
			return "dmy";
		}
	}
	return "iso_or_mdy";
}

function parseRegisterDate(
	raw: string,
	format: RegisterDateFormat,
): Day | null {
	const value = raw.trim();
	if (!value) return null;
	if (format === "dmy") {
		const match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(value);
		if (match) {
			const candidate = `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
			return isValidDay(candidate) ? candidate : null;
		}
	}
	return parseImportDate(value);
}

interface SplitMarker {
	index: number;
	total: number;
	cleanedMemo: string | null;
}

function parseSplitMemo(rawMemo: string): SplitMarker | null {
	const match = /^\s*split\s*\((\d+)\s*\/\s*(\d+)\)(?:\s+([\s\S]*))?$/i.exec(
		rawMemo,
	);
	if (!match) return null;
	const index = Number(match[1]);
	const total = Number(match[2]);
	if (
		!Number.isInteger(index) ||
		!Number.isInteger(total) ||
		index < 1 ||
		total < 1 ||
		index > total
	) {
		return null;
	}
	return {
		index,
		total,
		cleanedMemo: normalizeYnabText(match[3]),
	};
}

function registerYnabZipFlag(
	registry: YnabFlagTagRegistry,
	rawFlag: string | null | undefined,
	options?: { countTransaction?: boolean },
): string | null {
	const trimmed = normalizeYnabText(rawFlag);
	if (!trimmed) return null;
	const lower = trimmed.toLowerCase();
	if (isValidTagColor(lower)) {
		return registry.register(lower, null, options);
	}
	return registry.register("slate", trimmed, options);
}

interface ParsedRegisterRow {
	rowNumber: number;
	accountName: string;
	accountKey: string;
	flag: string | null;
	date: Day;
	payeeName: string | null;
	transferTargetName: string | null;
	categoryPair: { groupName: string; categoryName: string } | null;
	isReadyToAssign: boolean;
	rawMemo: string;
	memo: string | null;
	splitMarker: SplitMarker | null;
	amount: Minor;
	cleared: boolean;
	reconciled: boolean;
}

interface StagedSplitLine {
	ref: string;
	row: ParsedRegisterRow;
	memo: string | null;
	transferTargetAccountRef: string | null;
}

interface StagedTransaction {
	ref: string;
	accountRef: string;
	date: Day;
	amount: Minor;
	rows: ParsedRegisterRow[];
	splits: StagedSplitLine[];
	transferTargetAccountRef: string | null;
	memo: string | null;
	cleared: boolean;
	reconciled: boolean;
	entryKind: EntryKind;
}

function inferEntryKind(payeeName: string | null): EntryKind {
	const lower = payeeName?.trim().toLowerCase();
	if (lower === "starting balance") return "opening";
	if (lower === "reconciliation balance adjustment") return "adjustment";
	return "normal";
}

function pushBoundedError(errors: string[], message: string): void {
	if (errors.length < MAX_PARSE_ERRORS) {
		errors.push(message);
	}
}

/**
 * Parses an uploaded offline YNAB Export `.zip` archive (Plan CSV/TSV +
 * Register CSV/TSV) into a **Zero-Based Mode** `NormalizedBudgetImport` IR
 * plus preview metadata and non-blocking warnings.
 */
export function parseYnabExportZip(
	input: YnabZipSourceInput,
): MigrationParseResult {
	let entries: ExtractedZipEntry[];
	try {
		const archiveBytes = decodeBase64Zip(input.zipBase64);
		entries = extractZipEntries(archiveBytes);
	} catch (error) {
		const message =
			error instanceof ZipArchiveError
				? error.message
				: "The uploaded file is not a valid ZIP archive.";
		return { ok: false, errors: [message] };
	}

	const located = locateYnabZipFiles(entries);
	if (
		located.errors.length > 0 ||
		!located.planEntry ||
		!located.registerEntry
	) {
		return { ok: false, errors: located.errors };
	}

	const planTextRes = decodeUtf8TextEntry(located.planEntry, "Plan file");
	if (!planTextRes.ok) return { ok: false, errors: [planTextRes.error] };
	const registerTextRes = decodeUtf8TextEntry(
		located.registerEntry,
		"Register file",
	);
	if (!registerTextRes.ok) {
		return { ok: false, errors: [registerTextRes.error] };
	}

	const planDelimiter = detectDelimiter(
		planTextRes.text,
		located.planEntry.name,
	);
	const registerDelimiter = detectDelimiter(
		registerTextRes.text,
		located.registerEntry.name,
	);

	const planTableRes = parseDelimitedRows(
		planTextRes.text,
		planDelimiter,
		`Plan file ("${getBasename(located.planEntry.name)}")`,
	);
	if (!planTableRes.ok) return { ok: false, errors: [planTableRes.error] };

	const registerTableRes = parseDelimitedRows(
		registerTextRes.text,
		registerDelimiter,
		`Register file ("${getBasename(located.registerEntry.name)}")`,
	);
	if (!registerTableRes.ok) {
		return { ok: false, errors: [registerTableRes.error] };
	}

	if (planTableRes.rows.length === 0) {
		return {
			ok: false,
			errors: [
				`Plan file ("${getBasename(located.planEntry.name)}") is empty.`,
			],
		};
	}
	if (registerTableRes.rows.length === 0) {
		return {
			ok: false,
			errors: [
				`Register file ("${getBasename(located.registerEntry.name)}") is empty.`,
			],
		};
	}

	const planHeaders = buildHeaderIndex(planTableRes.rows[0]);
	const planMonthCol = findColumnIndex(planHeaders, ["month"]);
	const planCombinedCol = findColumnIndex(planHeaders, [
		"category group/category",
	]);
	const planGroupCol = findColumnIndex(planHeaders, [
		"category group",
		"master category",
	]);
	const planCategoryCol = findColumnIndex(planHeaders, [
		"category",
		"sub category",
	]);
	const planAssignedCol = findColumnIndex(planHeaders, [
		"assigned",
		"budgeted",
	]);
	const planActivityCol = findColumnIndex(planHeaders, ["activity"]);
	const planAvailableCol = findColumnIndex(planHeaders, ["available"]);

	const headerErrors: string[] = [];
	if (planMonthCol === undefined) {
		headerErrors.push(
			'Plan file is missing the required "Month" column header.',
		);
	}
	if (planAssignedCol === undefined) {
		headerErrors.push(
			'Plan file is missing the required "Assigned" (or "Budgeted") column header.',
		);
	}
	if (
		planCombinedCol === undefined &&
		planCategoryCol === undefined &&
		planGroupCol === undefined
	) {
		headerErrors.push(
			'Plan file is missing category columns ("Category Group/Category" or "Category Group" and "Category").',
		);
	}

	const regHeaders = buildHeaderIndex(registerTableRes.rows[0]);
	const regAccountCol = findColumnIndex(regHeaders, ["account"]);
	const regFlagCol = findColumnIndex(regHeaders, ["flag"]);
	const regDateCol = findColumnIndex(regHeaders, ["date"]);
	const regPayeeCol = findColumnIndex(regHeaders, ["payee"]);
	const regCombinedCol = findColumnIndex(regHeaders, [
		"category group/category",
	]);
	const regGroupCol = findColumnIndex(regHeaders, [
		"category group",
		"master category",
	]);
	const regCategoryCol = findColumnIndex(regHeaders, [
		"category",
		"sub category",
	]);
	const regMemoCol = findColumnIndex(regHeaders, ["memo"]);
	const regOutflowCol = findColumnIndex(regHeaders, ["outflow"]);
	const regInflowCol = findColumnIndex(regHeaders, ["inflow"]);
	const regClearedCol = findColumnIndex(regHeaders, ["cleared"]);

	if (regAccountCol === undefined) {
		headerErrors.push(
			'Register file is missing the required "Account" column header.',
		);
	}
	if (regDateCol === undefined) {
		headerErrors.push(
			'Register file is missing the required "Date" column header.',
		);
	}
	if (regOutflowCol === undefined || regInflowCol === undefined) {
		headerErrors.push(
			'Register file is missing the required "Outflow" and "Inflow" column headers.',
		);
	}

	if (headerErrors.length > 0) {
		return { ok: false, errors: headerErrors };
	}

	const planDataRows = planTableRes.rows.slice(1);
	const registerDataRows = registerTableRes.rows.slice(1);

	// 1. Infer currency across formatted amounts in Plan & Register
	const currencySamples: string[] = [];
	for (const row of planDataRows) {
		const assigned = getCell(row, planAssignedCol);
		if (assigned) currencySamples.push(assigned);
		const activity = getCell(row, planActivityCol);
		if (activity) currencySamples.push(activity);
		const available = getCell(row, planAvailableCol);
		if (available) currencySamples.push(available);
	}
	for (const row of registerDataRows) {
		const outflow = getCell(row, regOutflowCol);
		if (outflow) currencySamples.push(outflow);
		const inflow = getCell(row, regInflowCol);
		if (inflow) currencySamples.push(inflow);
	}
	const currency = inferYnabZipCurrency(currencySamples);

	// 2. Parse Plan rows (Category Groups, Categories, CC Payment Categories, Monthly Assigned)
	const parseErrors: string[] = [];
	const warnings: MigrationWarning[] = [];

	interface PlanCategoryRecord {
		ref: string;
		groupName: string;
		categoryName: string;
		isHidden: boolean;
		isCreditCardPayment: boolean;
		cardName: string | null;
	}

	const planGroupsOrder: Array<{
		key: string;
		name: string;
		isHidden: boolean;
	}> = [];
	const planGroupKeys = new Set<string>();
	const planCategoriesByKey = new Map<string, PlanCategoryRecord>();
	const ccPlanCategoryByCardKey = new Map<string, PlanCategoryRecord>();
	const hiddenCategoryAliasMap = new Map<string, string>(); // "origGroup\0cat" -> planCatKey
	const rawAssignmentsByKey = new Map<string, Minor>(); // "catRef\0month" -> assigned

	const ensurePlanGroup = (groupName: string, isHidden: boolean) => {
		const key = groupName.toLowerCase();
		if (!planGroupKeys.has(key)) {
			planGroupKeys.add(key);
			planGroupsOrder.push({ key, name: groupName, isHidden });
		}
	};

	for (let i = 0; i < planDataRows.length; i++) {
		const row = planDataRows[i];
		const rowNumber = i + 2;
		const rawMonth = getCell(row, planMonthCol);
		const month = parseYnabPlanMonth(rawMonth);
		if (!month) {
			pushBoundedError(
				parseErrors,
				`Plan file row ${rowNumber}: invalid Month "${rawMonth}".`,
			);
			continue;
		}

		const pair = parseCategoryColumns({
			combined: getCell(row, planCombinedCol),
			group: getCell(row, planGroupCol),
			category: getCell(row, planCategoryCol),
		});
		if (!pair?.categoryName) {
			continue;
		}

		const { groupName, categoryName } = pair;
		const groupLower = groupName.toLowerCase();
		if (
			isYnabInternalMasterGroup(groupName) ||
			isYnabReadyToAssignCategoryPair(groupName, categoryName)
		) {
			continue;
		}

		const rawAssigned = getCell(row, planAssignedCol);
		const assigned = parseYnabAmount(rawAssigned, currency);
		if (assigned === null) {
			pushBoundedError(
				parseErrors,
				`Plan file row ${rowNumber}: invalid Assigned amount "${rawAssigned}".`,
			);
			continue;
		}

		const isHiddenGroup = groupLower === "hidden categories";
		const hiddenCcMatch = isHiddenGroup
			? /^credit card payments\s*:\s*(.+)$/i.exec(categoryName)
			: null;
		const isCcPayment =
			groupLower === "credit card payments" || hiddenCcMatch !== null;

		let record: PlanCategoryRecord;
		if (isCcPayment) {
			const cardName = (hiddenCcMatch ? hiddenCcMatch[1] : categoryName).trim();
			const cardKey = cardName.toLowerCase();
			const existing = ccPlanCategoryByCardKey.get(cardKey);
			if (existing) {
				record = existing;
			} else {
				record = {
					ref: `ynab-zip:cc-cat:${ccPlanCategoryByCardKey.size}`,
					groupName: "Credit Card Payments",
					categoryName: cardName,
					isHidden: isHiddenGroup,
					isCreditCardPayment: true,
					cardName,
				};
				ccPlanCategoryByCardKey.set(cardKey, record);
			}
		} else {
			const resolvedGroup = groupName || "Uncategorized";
			const catKey = `${resolvedGroup.toLowerCase()}\u0000${categoryName.toLowerCase()}`;
			const existing = planCategoriesByKey.get(catKey);
			if (existing) {
				record = existing;
			} else {
				ensurePlanGroup(resolvedGroup, isHiddenGroup);
				record = {
					ref: `ynab-zip:cat:${planCategoriesByKey.size}`,
					groupName: resolvedGroup,
					categoryName,
					isHidden: isHiddenGroup,
					isCreditCardPayment: false,
					cardName: null,
				};
				planCategoriesByKey.set(catKey, record);

				// YNAB exports hidden categories as "Hidden Categories" -> "Original Group: Category"
				if (isHiddenGroup) {
					const colonIdx = categoryName.indexOf(":");
					if (colonIdx !== -1) {
						const origGroup = categoryName.slice(0, colonIdx).trim();
						const origCat = categoryName.slice(colonIdx + 1).trim();
						if (origGroup && origCat) {
							hiddenCategoryAliasMap.set(
								`${origGroup.toLowerCase()}\u0000${origCat.toLowerCase()}`,
								catKey,
							);
						}
					}
				}
			}
		}

		if (assigned !== 0) {
			const assignKey = `${record.ref}\u0000${month}`;
			rawAssignmentsByKey.set(
				assignKey,
				(rawAssignmentsByKey.get(assignKey) ?? 0) + assigned,
			);
		}
	}

	// 3. Parse Register rows
	const dateFormat = detectRegisterDateFormat(
		registerDataRows.map((row) => getCell(row, regDateCol)),
	);
	const parsedRegisterRows: ParsedRegisterRow[] = [];

	for (let i = 0; i < registerDataRows.length; i++) {
		const row = registerDataRows[i];
		const rowNumber = i + 2;

		const accountName = getCell(row, regAccountCol);
		if (!accountName) {
			pushBoundedError(
				parseErrors,
				`Register file row ${rowNumber}: missing Account name.`,
			);
			continue;
		}

		const rawDate = getCell(row, regDateCol);
		const date = parseRegisterDate(rawDate, dateFormat);
		if (!date) {
			pushBoundedError(
				parseErrors,
				`Register file row ${rowNumber}: invalid Date "${rawDate}".`,
			);
			continue;
		}

		const rawOutflow = getCell(row, regOutflowCol);
		const rawInflow = getCell(row, regInflowCol);
		const outflow = parseYnabAmount(rawOutflow, currency);
		if (outflow === null) {
			pushBoundedError(
				parseErrors,
				`Register file row ${rowNumber}: invalid Outflow amount "${rawOutflow}".`,
			);
			continue;
		}
		const inflow = parseYnabAmount(rawInflow, currency);
		if (inflow === null) {
			pushBoundedError(
				parseErrors,
				`Register file row ${rowNumber}: invalid Inflow amount "${rawInflow}".`,
			);
			continue;
		}
		const rawNet = Math.abs(inflow) - Math.abs(outflow);
		const amount: Minor = rawNet === 0 ? 0 : rawNet;

		const rawPayee = getCell(row, regPayeeCol);
		const payeeName = normalizeYnabText(rawPayee);
		const transferTargetName = payeeName
			? extractYnabTransferAccountName(payeeName)
			: null;

		const rawMemo = getCell(row, regMemoCol);
		const splitMarker = parseSplitMemo(rawMemo);
		const categoryPair = parseCategoryColumns({
			combined: getCell(row, regCombinedCol),
			group: getCell(row, regGroupCol),
			category: getCell(row, regCategoryCol),
		});
		const isReadyToAssign =
			categoryPair !== null &&
			(isYnabReadyToAssignCategoryPair(
				categoryPair.groupName,
				categoryPair.categoryName,
			) ||
				isYnabReadyToAssignCategory(categoryPair.categoryName));

		const { cleared, reconciled } = mapYnabClearedState(
			getCell(row, regClearedCol),
		);

		parsedRegisterRows.push({
			rowNumber,
			accountName,
			accountKey: accountName.toLowerCase(),
			flag: normalizeYnabText(getCell(row, regFlagCol)),
			date,
			payeeName,
			transferTargetName,
			categoryPair,
			isReadyToAssign,
			rawMemo,
			memo: normalizeYnabText(rawMemo),
			splitMarker,
			amount,
			cleared,
			reconciled,
		});
	}

	if (parseErrors.length > 0) {
		return { ok: false, errors: parseErrors };
	}

	// 4. Reconstruct Accounts from Register + Plan
	interface AccountSignals {
		name: string;
		key: string;
		balance: Minor;
		hasBudgetCategoryOrRta: boolean;
	}

	const accountSignalsOrder: AccountSignals[] = [];
	const accountSignalsByKey = new Map<string, AccountSignals>();

	const ensureAccountSignal = (name: string): AccountSignals => {
		const key = name.toLowerCase();
		const existing = accountSignalsByKey.get(key);
		if (existing) return existing;
		const created: AccountSignals = {
			name,
			key,
			balance: 0,
			hasBudgetCategoryOrRta: false,
		};
		accountSignalsByKey.set(key, created);
		accountSignalsOrder.push(created);
		return created;
	};

	for (const row of parsedRegisterRows) {
		const signal = ensureAccountSignal(row.accountName);
		signal.balance += row.amount;
		const hasNonInternalCategory =
			row.isReadyToAssign ||
			(row.categoryPair !== null &&
				row.categoryPair.categoryName.length > 0 &&
				row.categoryPair.categoryName.toLowerCase() !== "uncategorized" &&
				!SPLIT_PLACEHOLDER_CATEGORY_RE.test(row.categoryPair.categoryName));
		if (hasNonInternalCategory) {
			signal.hasBudgetCategoryOrRta = true;
		}
	}

	// Include any Credit Card account present in Plan's Credit Card Payments group
	// even if it has zero Register rows so its CC Payment Category links 1:1.
	for (const ccCat of ccPlanCategoryByCardKey.values()) {
		if (
			ccCat.cardName &&
			!accountSignalsByKey.has(ccCat.cardName.toLowerCase())
		) {
			ensureAccountSignal(ccCat.cardName);
		}
	}

	const accounts: NormalizedAccount[] = [];
	const accountByRef = new Map<string, NormalizedAccount>();
	const accountByKey = new Map<string, NormalizedAccount>();
	const accountMetadata = new Map<string, MigrationAccountPreviewMetadata>();

	for (const signal of accountSignalsOrder) {
		const matchedCcPlan = ccPlanCategoryByCardKey.get(signal.key);
		let type: AccountType;
		let onBudget: boolean;
		let closed = false;

		if (matchedCcPlan) {
			type = "credit_card";
			onBudget = true;
			closed = matchedCcPlan.isHidden && signal.balance === 0;
		} else if (signal.hasBudgetCategoryOrRta) {
			type = "checking";
			onBudget = true;
		} else {
			type = signal.balance < 0 ? "other_liability" : "other_asset";
			onBudget = false;
		}

		const account: NormalizedAccount = {
			ref: `ynab-zip:acc:${accounts.length}`,
			name: signal.name,
			type,
			onBudget,
			closed,
			notes: null,
			sortOrder: accounts.length,
			sourceBalance: null,
		};
		accounts.push(account);
		accountByRef.set(account.ref, account);
		accountByKey.set(signal.key, account);
		accountMetadata.set(account.ref, {
			sourceAccountType: null,
			canOverrideAsCreditCard: false,
		});
	}

	// 5. Build Category Groups & Categories (including 1:1 Credit Card Payment Categories)
	const categoryGroups: NormalizedCategoryGroup[] = [];
	const categories: NormalizedCategory[] = [];
	const groupRefByKey = new Map<string, string>();
	const groupCatCounts = new Map<string, number>();
	const categoryRefByKey = new Map<string, string>();
	const keptCategoryRefs = new Set<string>();

	const creditCardAccounts = accounts.filter(
		(account) => account.type === "credit_card" && account.onBudget,
	);
	if (creditCardAccounts.length > 0) {
		const ccGroupRef = "ynab-zip:group:cc-payments";
		categoryGroups.push({
			ref: ccGroupRef,
			name: "Credit Card Payments",
			kind: "cc_payment",
			sortOrder: 0,
			isHidden: false,
			budgetingScope: BUDGETING_SCOPE_NOT_CONFIGURED,
			flexBucket: FLEX_BUCKET_NOT_CONFIGURED,
			rollover: ROLLOVER_NOT_CONFIGURED,
		});

		let ccOrder = 0;
		for (const card of creditCardAccounts) {
			const planCc = ccPlanCategoryByCardKey.get(card.name.toLowerCase());
			const ref = planCc?.ref ?? `ynab-zip:cc-cat:${card.ref}`;
			categories.push({
				ref,
				groupRef: ccGroupRef,
				name: planCc?.categoryName ?? card.name,
				sortOrder: ccOrder++,
				isHidden: Boolean(planCc?.isHidden || card.closed),
				notes: null,
				flexBucket: FLEX_BUCKET_NOT_CONFIGURED,
				rollover: ROLLOVER_NOT_CONFIGURED,
				linkedAccountRef: card.ref,
			});
			keptCategoryRefs.add(ref);
		}
	}

	const ensureExpenseGroup = (name: string, isHidden: boolean): string => {
		const key = name.toLowerCase();
		const existing = groupRefByKey.get(key);
		if (existing) return existing;
		const ref = `ynab-zip:group:${categoryGroups.length}`;
		categoryGroups.push({
			ref,
			name,
			kind: "expense",
			sortOrder: categoryGroups.length,
			isHidden,
			budgetingScope: BUDGETING_SCOPE_NOT_CONFIGURED,
			flexBucket: FLEX_BUCKET_NOT_CONFIGURED,
			rollover: ROLLOVER_NOT_CONFIGURED,
		});
		groupRefByKey.set(key, ref);
		return ref;
	};

	const registerExpenseCategory = (params: {
		ref?: string;
		groupName: string;
		categoryName: string;
		isHidden: boolean;
	}): string => {
		const catKey = `${params.groupName.toLowerCase()}\u0000${params.categoryName.toLowerCase()}`;
		const existing = categoryRefByKey.get(catKey);
		if (existing) return existing;
		const groupRef = ensureExpenseGroup(params.groupName, params.isHidden);
		const order = groupCatCounts.get(groupRef) ?? 0;
		groupCatCounts.set(groupRef, order + 1);
		const ref = params.ref ?? `ynab-zip:cat:reg:${categories.length}`;
		categories.push({
			ref,
			groupRef,
			name: params.categoryName,
			sortOrder: order,
			isHidden: params.isHidden,
			notes: null,
			flexBucket: FLEX_BUCKET_NOT_CONFIGURED,
			rollover: ROLLOVER_NOT_CONFIGURED,
			linkedAccountRef: null,
		});
		categoryRefByKey.set(catKey, ref);
		keptCategoryRefs.add(ref);
		return ref;
	};

	// Populate groups and categories discovered in Plan (preserving Plan order)
	for (const group of planGroupsOrder) {
		const groupCats = [...planCategoriesByKey.values()].filter(
			(cat) => cat.groupName.toLowerCase() === group.key,
		);
		if (group.key === "hidden categories" && groupCats.length === 0) {
			continue;
		}
		ensureExpenseGroup(group.name, group.isHidden);
		for (const cat of groupCats) {
			registerExpenseCategory({
				ref: cat.ref,
				groupName: cat.groupName,
				categoryName: cat.categoryName,
				isHidden: cat.isHidden,
			});
		}
	}

	function resolveRegisterCategoryRef(
		row: ParsedRegisterRow,
		sourceAccount: NormalizedAccount,
		transferTargetAccount: NormalizedAccount | undefined,
	): string | null {
		if (!sourceAccount.onBudget) return null;
		if (transferTargetAccount?.onBudget) return null;
		if (row.isReadyToAssign || !row.categoryPair) return null;

		const { groupName, categoryName } = row.categoryPair;
		if (!categoryName) return null;
		const groupLower = groupName.toLowerCase();
		if (
			isYnabInternalMasterGroup(groupName) ||
			groupLower === "credit card payments" ||
			categoryName.toLowerCase() === "uncategorized" ||
			SPLIT_PLACEHOLDER_CATEGORY_RE.test(categoryName)
		) {
			return null;
		}

		const resolvedGroup = groupName || "Uncategorized";
		const directKey = `${resolvedGroup.toLowerCase()}\u0000${categoryName.toLowerCase()}`;
		const direct = categoryRefByKey.get(directKey);
		if (direct) return direct;

		const hiddenAliasKey = hiddenCategoryAliasMap.get(directKey);
		if (hiddenAliasKey) {
			const hiddenRef = categoryRefByKey.get(hiddenAliasKey);
			if (hiddenRef) return hiddenRef;
		}

		// If Register only had a bare Category name (no group), match unique Plan category by name
		if (!groupName) {
			const catLower = categoryName.toLowerCase();
			const nameMatches = categories.filter(
				(c) => c.linkedAccountRef === null && c.name.toLowerCase() === catLower,
			);
			if (nameMatches.length === 1) return nameMatches[0].ref;
		}

		// Otherwise materialize the category discovered in Register so categorization isn't lost
		return registerExpenseCategory({
			groupName: resolvedGroup,
			categoryName,
			isHidden: resolvedGroup.toLowerCase() === "hidden categories",
		});
	}

	// 6. Reconstruct Split Transactions from consecutive Split (k/N) rows
	const stagedTransactions: StagedTransaction[] = [];
	let incompleteSplitRowCount = 0;

	let idx = 0;
	while (idx < parsedRegisterRows.length) {
		const row = parsedRegisterRows[idx];
		const account = accountByKey.get(row.accountKey);
		if (!account) {
			idx += 1;
			continue;
		}

		const marker = row.splitMarker;
		if (
			marker &&
			marker.total >= 2 &&
			(marker.index === 1 || marker.index === marker.total)
		) {
			const step = marker.index === 1 ? 1 : -1;
			const expectedCount = marker.total;
			let validSequence = idx + expectedCount <= parsedRegisterRows.length;

			if (validSequence) {
				for (let offset = 0; offset < expectedCount; offset++) {
					const candidate = parsedRegisterRows[idx + offset];
					const candMarker = candidate.splitMarker;
					if (
						!candMarker ||
						candMarker.total !== expectedCount ||
						candMarker.index !== marker.index + offset * step ||
						candidate.accountKey !== row.accountKey ||
						candidate.date !== row.date
					) {
						validSequence = false;
						break;
					}
				}
			}

			if (validSequence) {
				const seqRows = parsedRegisterRows.slice(idx, idx + expectedCount);
				if (step === -1) seqRows.reverse();
				const parentRef = `ynab-zip:tx:${stagedTransactions.length}`;
				const totalAmount = seqRows.reduce((sum, r) => sum + r.amount, 0);
				const reconciled = seqRows.some((r) => r.reconciled);
				const cleared = reconciled || seqRows.some((r) => r.cleared);

				const splits: StagedSplitLine[] = seqRows.map((seqRow, splitIndex) => ({
					ref: `${parentRef}:split:${splitIndex}`,
					row: seqRow,
					memo: seqRow.splitMarker?.cleanedMemo ?? null,
					transferTargetAccountRef: seqRow.transferTargetName
						? (accountByKey.get(seqRow.transferTargetName.toLowerCase())?.ref ??
							null)
						: null,
				}));

				stagedTransactions.push({
					ref: parentRef,
					accountRef: account.ref,
					date: row.date,
					amount: totalAmount === 0 ? 0 : totalAmount,
					rows: seqRows,
					splits,
					transferTargetAccountRef: null,
					memo: null,
					cleared,
					reconciled,
					entryKind: "normal",
				});
				idx += expectedCount;
				continue;
			}
		}

		if (marker && marker.total >= 2) {
			incompleteSplitRowCount += 1;
		}

		const txRef = `ynab-zip:tx:${stagedTransactions.length}`;
		stagedTransactions.push({
			ref: txRef,
			accountRef: account.ref,
			date: row.date,
			amount: row.amount,
			rows: [row],
			splits: [],
			transferTargetAccountRef: row.transferTargetName
				? (accountByKey.get(row.transferTargetName.toLowerCase())?.ref ?? null)
				: null,
			memo: marker && marker.total === 1 ? marker.cleanedMemo : row.memo,
			cleared: row.cleared,
			reconciled: row.reconciled,
			entryKind: row.transferTargetName
				? "normal"
				: inferEntryKind(row.payeeName),
		});
		idx += 1;
	}

	if (incompleteSplitRowCount > 0) {
		warnings.push({
			code: "ynab_incomplete_split_rows",
			message: `${incompleteSplitRowCount} Register ${incompleteSplitRowCount === 1 ? "row had" : "rows had"} an incomplete Split (k/N) sequence and ${incompleteSplitRowCount === 1 ? "was" : "were"} imported as ${incompleteSplitRowCount === 1 ? "a standalone transaction" : "standalone transactions"}.`,
		});
	}

	// 7. Pair reciprocal Transfer : <Account> rows (split transfers first, then regular transfers)
	const nonSplitTransferPool = new Map<string, StagedTransaction[]>();
	const transferPoolKey = (
		accountRef: string,
		targetAccountRef: string,
		date: Day,
		amount: Minor,
	) => `${accountRef}\u0000${targetAccountRef}\u0000${date}\u0000${amount}`;

	for (const tx of stagedTransactions) {
		if (tx.splits.length > 0) continue;
		if (!tx.transferTargetAccountRef) continue;
		const key = transferPoolKey(
			tx.accountRef,
			tx.transferTargetAccountRef,
			tx.date,
			tx.amount,
		);
		const list = nonSplitTransferPool.get(key) ?? [];
		list.push(tx);
		nonSplitTransferPool.set(key, list);
	}

	const txTransferRef = new Map<string, string>();
	const splitTransferRef = new Map<string, string>();
	const stagedByRef = new Map(stagedTransactions.map((tx) => [tx.ref, tx]));
	let orphanedTransferCount = 0;

	const findCounterpart = (params: {
		sourceAccountRef: string;
		targetAccountRef: string;
		date: Day;
		amount: Minor;
		preferredMemo: string | null;
		excludeRef?: string;
	}): StagedTransaction | undefined => {
		const negated = params.amount === 0 ? 0 : -params.amount;
		const key = transferPoolKey(
			params.targetAccountRef,
			params.sourceAccountRef,
			params.date,
			negated,
		);
		const candidates = (nonSplitTransferPool.get(key) ?? []).filter(
			(candidate) =>
				candidate.ref !== params.excludeRef &&
				!txTransferRef.has(candidate.ref),
		);
		if (candidates.length === 0) return undefined;
		if (params.preferredMemo) {
			const memoLower = params.preferredMemo.toLowerCase();
			const memoMatch = candidates.find(
				(candidate) => candidate.memo?.toLowerCase() === memoLower,
			);
			if (memoMatch) return memoMatch;
		}
		return candidates[0];
	};

	// Pass 1: split transfer lines
	for (const tx of stagedTransactions) {
		for (const split of tx.splits) {
			if (!split.row.transferTargetName) continue;
			const targetRef = split.transferTargetAccountRef;
			if (!targetRef || targetRef === tx.accountRef) {
				orphanedTransferCount += 1;
				continue;
			}
			const counterpart = findCounterpart({
				sourceAccountRef: tx.accountRef,
				targetAccountRef: targetRef,
				date: tx.date,
				amount: split.row.amount,
				preferredMemo: split.memo,
				excludeRef: tx.ref,
			});
			if (counterpart) {
				splitTransferRef.set(split.ref, counterpart.ref);
				txTransferRef.set(counterpart.ref, tx.ref);
			} else {
				orphanedTransferCount += 1;
			}
		}
	}

	// Pass 2: regular (non-split) transfers
	for (const tx of stagedTransactions) {
		if (tx.splits.length > 0) continue;
		if (txTransferRef.has(tx.ref)) continue;
		const firstRow = tx.rows[0];
		if (!firstRow.transferTargetName) continue;
		const targetRef = tx.transferTargetAccountRef;
		if (!targetRef || targetRef === tx.accountRef) {
			orphanedTransferCount += 1;
			continue;
		}
		const counterpart = findCounterpart({
			sourceAccountRef: tx.accountRef,
			targetAccountRef: targetRef,
			date: tx.date,
			amount: tx.amount,
			preferredMemo: tx.memo,
			excludeRef: tx.ref,
		});
		if (counterpart) {
			txTransferRef.set(tx.ref, counterpart.ref);
			txTransferRef.set(counterpart.ref, tx.ref);
		} else {
			orphanedTransferCount += 1;
		}
	}

	if (orphanedTransferCount > 0) {
		warnings.push({
			code: "ynab_orphaned_transfers_unlinked",
			message: `${orphanedTransferCount} transfer ${orphanedTransferCount === 1 ? "row" : "rows"} had no matching counterpart and ${orphanedTransferCount === 1 ? "was" : "were"} imported as unlinked ${orphanedTransferCount === 1 ? "transaction" : "transactions"}.`,
		});
	}

	// 8. Payees, Flags -> Tags, and final NormalizedTransactions
	const payees: NormalizedPayee[] = [];
	const payeeRefByFoldedName = new Map<string, string>();

	function resolvePayeeRef(
		rawName: string | null,
		isTransfer: boolean,
	): string | null {
		if (isTransfer) return null;
		const name = normalizeYnabText(rawName);
		if (!name || isYnabTransferPayeeName(name)) return null;
		const folded = foldPayeeName(name);
		const existing = payeeRefByFoldedName.get(folded);
		if (existing) return existing;
		const ref = `ynab-zip:payee:${payees.length}`;
		payees.push({
			ref,
			name,
			autoCategoryRef: null,
			autoCategoryMode: "auto_learn",
			isHidden: false,
		});
		payeeRefByFoldedName.set(folded, ref);
		return ref;
	}

	const flagRegistry = createYnabFlagTagRegistry();
	const transactions: NormalizedTransaction[] = [];

	for (const staged of stagedTransactions) {
		const account = accountByRef.get(staged.accountRef);
		if (!account) continue;

		if (staged.splits.length > 0) {
			const txCountedFlagRefs = new Set<string>();
			const primaryFlagRaw = staged.rows.find((r) => r.flag !== null)?.flag;
			const parentFlagTagRef = registerYnabZipFlag(
				flagRegistry,
				primaryFlagRaw,
			);
			if (parentFlagTagRef) txCountedFlagRefs.add(parentFlagTagRef);

			const parentPayeeRaw =
				staged.rows.find((r) => r.payeeName && !r.transferTargetName)
					?.payeeName ?? null;
			const parentPayeeRef = resolvePayeeRef(parentPayeeRaw, false);

			const splits: NormalizedSplit[] = staged.splits.map((split) => {
				const subTransferRef = splitTransferRef.get(split.ref) ?? null;
				const counterpartAccount = subTransferRef
					? accountByRef.get(stagedByRef.get(subTransferRef)?.accountRef ?? "")
					: split.transferTargetAccountRef
						? accountByRef.get(split.transferTargetAccountRef)
						: undefined;

				const peekedSplitFlagRef = registerYnabZipFlag(
					flagRegistry,
					split.row.flag,
					{ countTransaction: false },
				);
				// Avoid repeating the parent transaction's flag on every split line
				const distinctSplitFlagRef =
					peekedSplitFlagRef && peekedSplitFlagRef !== parentFlagTagRef
						? !txCountedFlagRefs.has(peekedSplitFlagRef)
							? registerYnabZipFlag(flagRegistry, split.row.flag, {
									countTransaction: true,
								})
							: peekedSplitFlagRef
						: null;
				if (distinctSplitFlagRef) txCountedFlagRefs.add(distinctSplitFlagRef);

				const isTransfer =
					subTransferRef !== null || split.row.transferTargetName !== null;

				return {
					ref: split.ref,
					categoryRef: resolveRegisterCategoryRef(
						split.row,
						account,
						counterpartAccount,
					),
					payeeRef: resolvePayeeRef(split.row.payeeName, isTransfer),
					transferRef: subTransferRef,
					amount: split.row.amount,
					memo: split.memo,
					tagRefs: distinctSplitFlagRef ? [distinctSplitFlagRef] : [],
				};
			});

			transactions.push({
				ref: staged.ref,
				accountRef: account.ref,
				date: staged.date,
				amount: staged.amount,
				payeeRef: parentPayeeRef,
				categoryRef: null,
				memo: null,
				originalStatement: null,
				cleared: staged.cleared,
				reconciled: staged.reconciled,
				transferRef: null,
				reviewStatus: "reviewed",
				reviewNote: null,
				isHidden: false,
				entryKind: "normal",
				importId: null,
				externalTransactionId: null,
				matchState: "none",
				matchedPreviousSnapshot: null,
				transferPairSnapshot: null,
				transferPairUnlinked: false,
				scheduleRef: null,
				createdAt: null,
				tagRefs: parentFlagTagRef ? [parentFlagTagRef] : [],
				splits,
			});
			continue;
		}

		const row = staged.rows[0];
		const transferRef = txTransferRef.get(staged.ref) ?? null;
		const counterpartAccount = transferRef
			? accountByRef.get(stagedByRef.get(transferRef)?.accountRef ?? "")
			: staged.transferTargetAccountRef
				? accountByRef.get(staged.transferTargetAccountRef)
				: undefined;
		const isTransfer = transferRef !== null || row.transferTargetName !== null;
		const flagTagRef = registerYnabZipFlag(flagRegistry, row.flag);

		transactions.push({
			ref: staged.ref,
			accountRef: account.ref,
			date: staged.date,
			amount: staged.amount,
			payeeRef: resolvePayeeRef(row.payeeName, isTransfer),
			categoryRef: resolveRegisterCategoryRef(row, account, counterpartAccount),
			memo: staged.memo,
			originalStatement:
				transferRef === null && row.transferTargetName !== null
					? row.payeeName
					: null,
			cleared: staged.cleared,
			reconciled: staged.reconciled,
			transferRef,
			reviewStatus: "reviewed",
			reviewNote: null,
			isHidden: false,
			entryKind: staged.entryKind,
			importId: null,
			externalTransactionId: null,
			matchState: "none",
			matchedPreviousSnapshot: null,
			transferPairSnapshot: null,
			transferPairUnlinked: false,
			scheduleRef: null,
			createdAt: null,
			tagRefs: flagTagRef ? [flagTagRef] : [],
			splits: [],
		});
	}

	const { tags, flagTagMappings } = flagRegistry.finalize();

	// 9. Monthly Assigned history (skipping zero totals)
	const assignments: NormalizedAssignment[] = [];
	for (const [key, assigned] of rawAssignmentsByKey) {
		if (assigned === 0) continue;
		const [categoryRef, month] = key.split("\u0000");
		if (!keptCategoryRefs.has(categoryRef)) continue;
		assignments.push({ categoryRef, month, assigned });
	}

	const data: NormalizedBudgetImport = {
		budget: {
			name: inferBudgetName(located.planEntry.name, input.fileName),
			currency,
			mode: "zero_based",
			timezone: "UTC",
			referenceMonthlyIncome: null,
			forecastLayout: "flex",
			flexLayoutInitialized: false,
			flexBudgetRollover: ROLLOVER_NOT_CONFIGURED,
		},
		accounts,
		categoryGroups,
		categories,
		payees,
		tags,
		transactions,
		assignments,
		plannedEntries: [],
		rolloverMoves: [],
		rolloverResets: [],
		targets: [],
		targetSnoozes: [],
		scheduledTransactions: [],
		balanceSnapshots: [],
		transactionRules: [],
		focusedViews: [],
		importMappings: [],
		syncedTransactionTombstones: [],
	};

	return {
		ok: true,
		data,
		warnings,
		sourceFormat: null,
		previewMetadata: {
			accounts: accountMetadata,
			flagTagMappings,
		},
	};
}

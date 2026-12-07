import { createHash } from "node:crypto";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type * as schema from "@/db/schema";
import {
	budget,
	financialAccount,
	importMapping,
	payee,
	transaction,
	transactionTag,
} from "@/db/schema";
import { type Day, isValidDay, type Minor } from "@/lib/contracts/common";
import type {
	ImportColumnMap,
	ImportCommitInput,
	ImportCommitResponse,
	ImportFileType,
	ImportMappingDto,
	ImportPreviewResponse,
	ImportRowPreview,
} from "@/lib/contracts/planning";
import { getMinorUnitExponent } from "@/lib/currency";
import { generateId } from "@/lib/id";
import {
	addCatalogPayee,
	loadBudgetRuleSet,
	resolveRulePayeeName,
} from "@/lib/services/rule-engine-service";
import { writeRuleSplitLines } from "@/lib/services/rule-split-writer";
import { linkTransferCounterpart } from "@/lib/services/rule-transfer-counterpart";

type Db = BunSQLiteDatabase<typeof schema>;

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_REQUEST_BYTES = 7 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;

export class ImportServiceError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.name = "ImportServiceError";
		this.status = status;
	}
}

export async function readBoundedJsonObject(
	request: Request,
	maxBytes = MAX_IMPORT_REQUEST_BYTES,
): Promise<Record<string, unknown>> {
	const contentLengthHeader = request.headers.get("content-length");
	if (contentLengthHeader !== null) {
		const contentLength = Number(contentLengthHeader);
		if (Number.isFinite(contentLength) && contentLength > maxBytes) {
			throw new ImportServiceError(
				413,
				`Request body exceeds maximum size of ${maxBytes} bytes`,
			);
		}
	}

	let rawText: string;
	if (request.body) {
		const reader = request.body.getReader();
		const chunks: Uint8Array[] = [];
		let totalBytes = 0;
		try {
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				totalBytes += value.byteLength;
				if (totalBytes > maxBytes) {
					await reader.cancel();
					throw new ImportServiceError(
						413,
						`Request body exceeds maximum size of ${maxBytes} bytes`,
					);
				}
				chunks.push(value);
			}
		} finally {
			reader.releaseLock();
		}
		const merged = new Uint8Array(totalBytes);
		let offset = 0;
		for (const chunk of chunks) {
			merged.set(chunk, offset);
			offset += chunk.byteLength;
		}
		rawText = new TextDecoder().decode(merged);
	} else {
		rawText = await request.text();
		if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
			throw new ImportServiceError(
				413,
				`Request body exceeds maximum size of ${maxBytes} bytes`,
			);
		}
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(rawText);
	} catch {
		throw new ImportServiceError(400, "Invalid JSON request body");
	}

	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new ImportServiceError(400, "Request body must be a JSON object");
	}

	return parsed as Record<string, unknown>;
}

export interface CreateImportMappingInput {
	name: string;
	fileType: ImportFileType;
	columnMap: ImportColumnMap;
}

export interface ImportPreviewInput {
	accountId: string;
	fileType: ImportFileType;
	contents: string;
	columnMap?: ImportColumnMap;
}

interface ParsedCandidateRow {
	rowNumber: number;
	date: Day | null;
	amount: Minor | null;
	payeeName: string | null;
	originalStatement: string | null;
	memo: string | null;
	explicitImportId: string | null;
	error: string | null;
}

function isValidFileType(value: unknown): value is ImportFileType {
	return value === "csv" || value === "ofx";
}

function normalizeHeader(header: string): string {
	return header
		.trim()
		.toLowerCase()
		.replace(/[_-]+/g, " ")
		.replace(/\s+/g, " ");
}

function normalizeTextForHash(value: string | null): string {
	if (!value) return "";
	return value.trim().toLowerCase().replace(/\s+/g, " ");
}

const XML_ENTITY_MAP: Record<string, string> = {
	"&amp;": "&",
	"&lt;": "<",
	"&gt;": ">",
	"&quot;": '"',
	"&apos;": "'",
};

function decodeXmlEntities(text: string): string {
	return text.replace(
		/&(?:amp|lt|gt|quot|apos|#(\d+)|#x([0-9a-f]+));/gi,
		(match, dec?: string, hex?: string) => {
			if (dec !== undefined) {
				const codePoint = Number.parseInt(dec, 10);
				if (codePoint >= 0 && codePoint <= 0x10ffff) {
					return String.fromCodePoint(codePoint);
				}
				return match;
			}
			if (hex !== undefined) {
				const codePoint = Number.parseInt(hex, 16);
				if (codePoint >= 0 && codePoint <= 0x10ffff) {
					return String.fromCodePoint(codePoint);
				}
				return match;
			}
			return XML_ENTITY_MAP[match.toLowerCase()] ?? match;
		},
	);
}

export interface ParseCsvOptions {
	maxDataRows?: number;
}

/**
 * RFC 4180 compliant CSV parser supporting quoted fields, escaped "" quotes,
 * embedded commas/newlines, and CRLF/LF line endings.
 */
export function parseCsv(
	contents: string,
	options?: ParseCsvOptions,
): string[][] {
	const text = contents.startsWith("\uFEFF") ? contents.slice(1) : contents;
	const maxDataRows = options?.maxDataRows;
	const rows: string[][] = [];
	let currentRow: string[] = [];
	let field = "";
	let inQuotes = false;
	let closedQuote = false;
	let hasHeader = false;
	let dataRecordCount = 0;

	const finalizeRow = () => {
		currentRow.push(field);
		field = "";
		closedQuote = false;
		const isBlank =
			currentRow.length === 1 && currentRow[0].trim().length === 0;
		if (!hasHeader && !isBlank) {
			hasHeader = true;
			rows.push(currentRow);
		} else {
			dataRecordCount++;
			if (maxDataRows !== undefined && dataRecordCount > maxDataRows) {
				throw new ImportServiceError(
					400,
					`Import exceeds maximum of ${maxDataRows} rows`,
				);
			}
			if (!isBlank) {
				rows.push(currentRow);
			}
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
			if (ch === ",") {
				currentRow.push(field);
				field = "";
				closedQuote = false;
			} else if (ch === "\r" || ch === "\n") {
				if (ch === "\r" && text[i + 1] === "\n") {
					i++;
				}
				finalizeRow();
			} else {
				throw new ImportServiceError(
					400,
					"Malformed CSV: unexpected character after closing quote",
				);
			}
			continue;
		}

		if (ch === '"') {
			if (field.length === 0) {
				inQuotes = true;
			} else {
				throw new ImportServiceError(
					400,
					"Malformed CSV: unexpected quote in unquoted field",
				);
			}
		} else if (ch === ",") {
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
		throw new ImportServiceError(
			400,
			"Malformed CSV: unterminated quoted field",
		);
	}

	if (field.length > 0 || currentRow.length > 0 || closedQuote) {
		finalizeRow();
	}

	return rows;
}

export function guessCsvColumnMap(columns: string[]): ImportColumnMap {
	const normalized = columns.map((col) => ({
		original: col,
		norm: normalizeHeader(col),
	}));

	const findExact = (candidates: string[]): string | undefined => {
		for (const candidate of candidates) {
			const match = normalized.find((c) => c.norm === candidate);
			if (match) return match.original;
		}
		return undefined;
	};

	const findContains = (candidates: string[]): string | undefined => {
		for (const candidate of candidates) {
			const match = normalized.find((c) => c.norm.includes(candidate));
			if (match) return match.original;
		}
		return undefined;
	};

	const date =
		findExact([
			"date",
			"transaction date",
			"trans date",
			"posting date",
			"post date",
			"posted date",
			"txn date",
		]) ??
		findContains(["date"]) ??
		"";

	const payee =
		findExact([
			"payee",
			"description",
			"merchant",
			"name",
			"vendor",
			"payee name",
			"counterparty",
		]) ?? findContains(["payee", "description", "merchant"]);

	const memo =
		findExact(["memo", "note", "notes", "reference", "details", "comment"]) ??
		findContains(["memo", "note"]);

	const inflow =
		findExact([
			"inflow",
			"credit",
			"deposit",
			"deposits",
			"credit amount",
			"money in",
		]) ?? findContains(["inflow", "credit", "deposit"]);

	const outflow =
		findExact([
			"outflow",
			"debit",
			"withdrawal",
			"withdrawals",
			"debit amount",
			"money out",
		]) ?? findContains(["outflow", "debit", "withdrawal"]);

	const amount =
		findExact([
			"amount",
			"value",
			"total",
			"net amount",
			"transaction amount",
		]) ?? (!inflow && !outflow ? findContains(["amount"]) : undefined);

	const importId = findExact([
		"import id",
		"importid",
		"fitid",
		"transaction id",
		"txn id",
		"reference id",
	]);

	const map: ImportColumnMap = { date };
	if (amount) {
		map.amount = amount;
	} else {
		if (inflow) map.inflow = inflow;
		if (outflow) map.outflow = outflow;
	}
	if (payee) map.payee = payee;
	if (memo) map.memo = memo;
	if (importId) map.importId = importId;

	return map;
}

export function parseImportDate(raw: string): Day | null {
	const value = raw.trim();
	if (!value) return null;

	// YYYY-MM-DD or YYYY/MM/DD (optionally followed by time part)
	const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/.exec(
		value,
	);
	if (isoMatch) {
		const candidate = `${isoMatch[1]}-${isoMatch[2].padStart(2, "0")}-${isoMatch[3].padStart(2, "0")}`;
		return isValidDay(candidate) ? candidate : null;
	}

	// MM/DD/YYYY or M/D/YYYY (or MM-DD-YYYY)
	const usMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(value);
	if (usMatch) {
		const candidate = `${usMatch[3]}-${usMatch[1].padStart(2, "0")}-${usMatch[2].padStart(2, "0")}`;
		return isValidDay(candidate) ? candidate : null;
	}

	return null;
}

export function parseOfxDate(raw: string): Day | null {
	const value = raw.trim();
	const match = /^(\d{4})(\d{2})(\d{2})/.exec(value);
	if (!match) return null;
	const candidate = `${match[1]}-${match[2]}-${match[3]}`;
	return isValidDay(candidate) ? candidate : null;
}

const VALID_AMOUNT_NUMBER_RE = /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/;

/**
 * Parses currency-formatted amount strings (symbols, commas, leading +/-,
 * accounting parentheses) into integer minor units for the given currency.
 */
export function parseImportAmount(
	raw: string,
	currencyCode: string,
): Minor | null {
	let value = raw.trim();
	if (!value) return null;

	let negative = false;
	let hasParens = false;
	let hasSign = false;

	if (value.startsWith("(") || value.endsWith(")")) {
		if (!(value.startsWith("(") && value.endsWith(")"))) {
			return null;
		}
		hasParens = true;
		negative = true;
		value = value.slice(1, -1).trim();
		if (!value) return null;
	}

	const consumeSign = (): boolean => {
		if (value.startsWith("-") || value.startsWith("+")) {
			if (hasParens || hasSign) {
				return false;
			}
			hasSign = true;
			if (value.startsWith("-")) {
				negative = true;
			}
			value = value.slice(1).trimStart();
		}
		return true;
	};

	if (!consumeSign()) return null;

	let hasPrefixIso = false;
	let hasPrefixSymbol = false;

	if (/^[A-Z]{3}(?=[\s+-]|[$€£¥₹]|\d)/.test(value)) {
		hasPrefixIso = true;
		value = value.slice(3).trimStart();
		if (!consumeSign()) return null;
	}

	if (/^[$€£¥₹]/.test(value)) {
		hasPrefixSymbol = true;
		value = value.slice(1).trimStart();
		if (!consumeSign()) return null;
	}

	if (!hasPrefixIso && /(?:\s+[A-Z]{3}|(?<=\d)[A-Z]{3})$/.test(value)) {
		value = value.replace(/(?:\s+[A-Z]{3}|(?<=\d)[A-Z]{3})$/, "").trimEnd();
	}
	if (!hasPrefixSymbol && /[$€£¥₹]$/.test(value)) {
		value = value.slice(0, -1).trimEnd();
	}

	if (!VALID_AMOUNT_NUMBER_RE.test(value)) {
		return null;
	}

	const normalized = value.replace(/,/g, "");
	const exponent = getMinorUnitExponent(currencyCode);
	const [wholePart, fracPart = ""] = normalized.split(".");

	let scaled: number;
	if (exponent === 0) {
		const whole = Number(wholePart);
		const roundUp = fracPart.length > 0 && Number(fracPart[0]) >= 5 ? 1 : 0;
		scaled = whole + roundUp;
	} else {
		const paddedFrac = fracPart.padEnd(exponent, "0");
		const keptFrac = paddedFrac.slice(0, exponent);
		const nextDigit =
			fracPart.length > exponent ? Number(fracPart[exponent]) : 0;
		const roundUp = nextDigit >= 5 ? 1 : 0;
		scaled = Number(wholePart + keptFrac) + roundUp;
	}

	if (!Number.isSafeInteger(scaled)) {
		return null;
	}

	const signed = negative ? -scaled : scaled;
	return signed === 0 ? 0 : signed;
}

function extractOfxTag(block: string, tagName: string): string | null {
	const xmlRegex = new RegExp(`<${tagName}>([^<]*)</${tagName}>`, "i");
	const xmlMatch = xmlRegex.exec(block);
	if (xmlMatch) {
		const value = decodeXmlEntities(xmlMatch[1].trim());
		return value.length > 0 ? value : null;
	}

	const sgmlRegex = new RegExp(`<${tagName}>([^<\\r\\n]*)`, "i");
	const sgmlMatch = sgmlRegex.exec(block);
	if (!sgmlMatch) return null;
	const value = decodeXmlEntities(sgmlMatch[1].trim());
	return value.length > 0 ? value : null;
}

function parseOfxBlocks(contents: string, maxRows?: number): string[] {
	const blocks: string[] = [];
	const regex =
		/<STMTTRN>([\s\S]*?)(?:<\/STMTTRN>|(?=<STMTTRN>|<\/BANKTRANLIST>|<\/CCSTMTTRNRS>|$))/gi;
	let match = regex.exec(contents);
	while (match !== null) {
		if (maxRows !== undefined && blocks.length >= maxRows) {
			throw new ImportServiceError(
				400,
				`Import exceeds maximum of ${maxRows} rows`,
			);
		}
		blocks.push(match[1]);
		match = regex.exec(contents);
	}
	return blocks;
}

function buildFallbackImportTupleKey(
	date: Day,
	amount: Minor,
	payeeName: string | null,
	memo: string | null,
): string {
	return JSON.stringify([
		date,
		amount,
		normalizeTextForHash(payeeName),
		normalizeTextForHash(memo),
	]);
}

function computeHashedImportId(
	prefix: "csv" | "ofx",
	tupleKey: string,
	occurrenceIndex: number,
): string {
	const hash = createHash("sha256").update(tupleKey).digest("hex").slice(0, 16);
	return `${prefix}:${hash}:${occurrenceIndex}`;
}

export class ImportService {
	private db: Db;

	constructor(db: Db) {
		this.db = db;
	}

	listMappings(budgetId: string): ImportMappingDto[] {
		const rows = this.db
			.select()
			.from(importMapping)
			.where(eq(importMapping.budgetId, budgetId))
			.orderBy(asc(importMapping.name), asc(importMapping.createdAt))
			.all();

		return rows.map((row) => ({
			id: row.id,
			budgetId: row.budgetId,
			name: row.name,
			fileType: row.fileType as ImportFileType,
			columnMap: row.columnMap as unknown as ImportColumnMap,
		}));
	}

	createMapping(
		budgetId: string,
		input: CreateImportMappingInput,
	): ImportMappingDto {
		const budgetRow = this.db
			.select({ id: budget.id })
			.from(budget)
			.where(eq(budget.id, budgetId))
			.get();
		if (!budgetRow) {
			throw new ImportServiceError(404, "Budget not found");
		}

		const name = typeof input.name === "string" ? input.name.trim() : "";
		if (!name) {
			throw new ImportServiceError(400, "Mapping name is required");
		}
		if (!isValidFileType(input.fileType)) {
			throw new ImportServiceError(400, "fileType must be 'csv' or 'ofx'");
		}
		if (
			!input.columnMap ||
			typeof input.columnMap !== "object" ||
			Array.isArray(input.columnMap)
		) {
			throw new ImportServiceError(400, "columnMap must be an object");
		}
		if (
			input.fileType === "csv" &&
			(typeof input.columnMap.date !== "string" ||
				input.columnMap.date.trim().length === 0)
		) {
			throw new ImportServiceError(
				400,
				"columnMap.date is required for CSV mappings",
			);
		}

		const id = generateId();
		const now = new Date();
		const storedMap: Record<string, string> = {};
		for (const [k, v] of Object.entries(input.columnMap)) {
			if (typeof v === "string" && v.length > 0) {
				storedMap[k] = v;
			}
		}

		this.db
			.insert(importMapping)
			.values({
				id,
				budgetId,
				name,
				fileType: input.fileType,
				columnMap: storedMap,
				createdAt: now,
				updatedAt: now,
			})
			.run();

		return {
			id,
			budgetId,
			name,
			fileType: input.fileType,
			columnMap: storedMap as unknown as ImportColumnMap,
		};
	}

	deleteMapping(budgetId: string, mappingId: string): void {
		const existing = this.db
			.select({ id: importMapping.id })
			.from(importMapping)
			.where(
				and(
					eq(importMapping.id, mappingId),
					eq(importMapping.budgetId, budgetId),
				),
			)
			.get();

		if (!existing) {
			throw new ImportServiceError(404, "Import mapping not found");
		}

		this.db
			.delete(importMapping)
			.where(
				and(
					eq(importMapping.id, mappingId),
					eq(importMapping.budgetId, budgetId),
				),
			)
			.run();
	}

	private validateBoundsAndParse(
		fileType: ImportFileType,
		contents: string,
		currencyCode: string,
		columnMap?: ImportColumnMap,
	): { columns: string[]; candidates: ParsedCandidateRow[] } {
		if (!isValidFileType(fileType)) {
			throw new ImportServiceError(400, "fileType must be 'csv' or 'ofx'");
		}
		if (typeof contents !== "string") {
			throw new ImportServiceError(400, "contents must be a string");
		}
		if (Buffer.byteLength(contents, "utf8") > MAX_IMPORT_BYTES) {
			throw new ImportServiceError(
				400,
				`Import file exceeds maximum size of ${MAX_IMPORT_BYTES} bytes`,
			);
		}

		if (
			columnMap !== undefined &&
			(columnMap === null ||
				typeof columnMap !== "object" ||
				Array.isArray(columnMap))
		) {
			throw new ImportServiceError(400, "columnMap must be an object");
		}

		if (fileType === "ofx") {
			return this.parseOfxCandidates(contents, currencyCode);
		}
		return this.parseCsvCandidates(contents, currencyCode, columnMap);
	}

	private parseCsvCandidates(
		contents: string,
		currencyCode: string,
		providedMap?: ImportColumnMap,
	): { columns: string[]; candidates: ParsedCandidateRow[] } {
		const parsedRows = parseCsv(contents, { maxDataRows: MAX_IMPORT_ROWS });
		if (parsedRows.length === 0) {
			return { columns: [], candidates: [] };
		}

		const columns = parsedRows[0].map((col) => col.trim());
		const dataRows = parsedRows.slice(1);

		const colIndex = new Map<string, number>();
		columns.forEach((col, index) => {
			if (!colIndex.has(col)) {
				colIndex.set(col, index);
			}
		});

		const columnMap = providedMap ?? guessCsvColumnMap(columns);
		const getCell = (row: string[], columnName?: string): string => {
			if (!columnName) return "";
			const idx = colIndex.get(columnName);
			if (idx === undefined) return "";
			return (row[idx] ?? "").trim();
		};

		const hasAmountCol = Boolean(columnMap.amount);
		const hasInflowOrOutflowCol = Boolean(
			columnMap.inflow || columnMap.outflow,
		);

		const candidates: ParsedCandidateRow[] = dataRows.map((row, idx) => {
			const rowNumber = idx + 1;
			if (row.length !== columns.length) {
				return {
					rowNumber,
					date: null,
					amount: null,
					payeeName: null,
					originalStatement: null,
					memo: null,
					explicitImportId: null,
					error: `Malformed row: expected ${columns.length} columns, found ${row.length}`,
				};
			}

			const rawDate = getCell(row, columnMap.date);
			const date = parseImportDate(rawDate);

			const rawPayee = getCell(row, columnMap.payee);
			const payeeName = rawPayee.length > 0 ? rawPayee : null;

			const rawMemo = getCell(row, columnMap.memo);
			const memo = rawMemo.length > 0 ? rawMemo : null;

			const originalStatement = payeeName ?? memo;

			const rawImportId = getCell(row, columnMap.importId);
			const explicitImportId =
				rawImportId.length > 0 ? `csv:${rawImportId}` : null;

			let amount: Minor | null = null;
			let amountError: string | null = null;

			if (hasAmountCol) {
				const rawAmount = getCell(row, columnMap.amount);
				if (!rawAmount) {
					amountError = "Missing amount";
				} else {
					amount = parseImportAmount(rawAmount, currencyCode);
					if (amount === null) {
						amountError = `Invalid amount: "${rawAmount}"`;
					}
				}
			} else if (hasInflowOrOutflowCol) {
				const rawInflow = getCell(row, columnMap.inflow);
				const rawOutflow = getCell(row, columnMap.outflow);
				if (!rawInflow && !rawOutflow) {
					amountError = "Missing inflow/outflow amount";
				} else {
					const inflow = rawInflow
						? parseImportAmount(rawInflow, currencyCode)
						: 0;
					const outflow = rawOutflow
						? parseImportAmount(rawOutflow, currencyCode)
						: 0;
					if (inflow === null) {
						amountError = `Invalid inflow amount: "${rawInflow}"`;
					} else if (outflow === null) {
						amountError = `Invalid outflow amount: "${rawOutflow}"`;
					} else {
						const net = Math.abs(inflow) - Math.abs(outflow);
						amount = net === 0 ? 0 : net;
					}
				}
			} else {
				amountError = "No amount, inflow, or outflow column mapped";
			}

			let error: string | null = null;
			if (!date) {
				error = rawDate ? `Invalid date: "${rawDate}"` : "Missing date";
			} else if (amountError) {
				error = amountError;
			}

			return {
				rowNumber,
				date,
				amount,
				payeeName,
				originalStatement,
				memo,
				explicitImportId,
				error,
			};
		});

		return { columns, candidates };
	}

	private parseOfxCandidates(
		contents: string,
		currencyCode: string,
	): { columns: string[]; candidates: ParsedCandidateRow[] } {
		const blocks = parseOfxBlocks(contents, MAX_IMPORT_ROWS);

		const columns = ["DTPOSTED", "TRNAMT", "FITID", "NAME", "MEMO"];
		const candidates: ParsedCandidateRow[] = blocks.map((block, idx) => {
			const rowNumber = idx + 1;
			const rawDate = extractOfxTag(block, "DTPOSTED");
			const date = rawDate ? parseOfxDate(rawDate) : null;

			const rawAmount = extractOfxTag(block, "TRNAMT");
			const amount = rawAmount
				? parseImportAmount(rawAmount, currencyCode)
				: null;

			const fitid = extractOfxTag(block, "FITID");
			const payeeName = extractOfxTag(block, "NAME");
			const memo = extractOfxTag(block, "MEMO");
			const originalStatement = payeeName ?? memo;

			let error: string | null = null;
			if (!date) {
				error = rawDate ? `Invalid DTPOSTED: "${rawDate}"` : "Missing DTPOSTED";
			} else if (amount === null) {
				error = rawAmount ? `Invalid TRNAMT: "${rawAmount}"` : "Missing TRNAMT";
			}

			return {
				rowNumber,
				date,
				amount,
				payeeName,
				originalStatement,
				memo,
				explicitImportId: fitid ? `ofx:${fitid}` : null,
				error,
			};
		});

		return { columns, candidates };
	}

	private classifyRows(
		fileType: ImportFileType,
		candidates: ParsedCandidateRow[],
		existingImportIds: Set<string>,
	): ImportRowPreview[] {
		const occurrenceCounts = new Map<string, number>();
		const seenImportIds = new Set<string>();

		return candidates.map((row) => {
			if (row.error !== null || row.date === null || row.amount === null) {
				return {
					rowNumber: row.rowNumber,
					date: row.date,
					amount: row.amount,
					payeeName: row.payeeName,
					originalStatement: row.originalStatement,
					memo: row.memo,
					importId: null,
					status: "invalid" as const,
					error: row.error ?? "Invalid row",
				};
			}

			let importId: string;
			if (row.explicitImportId) {
				importId = row.explicitImportId;
			} else {
				const baseKey = buildFallbackImportTupleKey(
					row.date,
					row.amount,
					row.payeeName,
					row.memo,
				);
				const occurrenceIndex = (occurrenceCounts.get(baseKey) ?? 0) + 1;
				occurrenceCounts.set(baseKey, occurrenceIndex);
				importId = computeHashedImportId(fileType, baseKey, occurrenceIndex);
			}

			const isDuplicate =
				existingImportIds.has(importId) || seenImportIds.has(importId);
			seenImportIds.add(importId);

			return {
				rowNumber: row.rowNumber,
				date: row.date,
				amount: row.amount,
				payeeName: row.payeeName,
				originalStatement: row.originalStatement,
				memo: row.memo,
				importId,
				status: isDuplicate ? ("duplicate" as const) : ("ready" as const),
				error: null,
			};
		});
	}

	private getAccountAndCurrency(
		budgetId: string,
		accountId: string,
	): {
		account: typeof financialAccount.$inferSelect;
		currency: string;
	} {
		const account = this.db
			.select()
			.from(financialAccount)
			.where(
				and(
					eq(financialAccount.id, accountId),
					eq(financialAccount.budgetId, budgetId),
				),
			)
			.get();

		if (!account) {
			throw new ImportServiceError(404, "Account not found in budget");
		}

		const budgetRow = this.db
			.select({ currency: budget.currency })
			.from(budget)
			.where(eq(budget.id, budgetId))
			.get();

		return {
			account,
			currency: budgetRow?.currency ?? "USD",
		};
	}

	private loadExistingImportIds(
		dbOrTx: Pick<Db, "select">,
		accountId: string,
	): Set<string> {
		const rows = dbOrTx
			.select({ importId: transaction.importId })
			.from(transaction)
			.where(
				and(
					eq(transaction.accountId, accountId),
					isNotNull(transaction.importId),
				),
			)
			.all();

		const set = new Set<string>();
		for (const row of rows) {
			if (row.importId) {
				set.add(row.importId);
			}
		}
		return set;
	}

	preview(budgetId: string, input: ImportPreviewInput): ImportPreviewResponse {
		const { currency } = this.getAccountAndCurrency(budgetId, input.accountId);
		const { columns, candidates } = this.validateBoundsAndParse(
			input.fileType,
			input.contents,
			currency,
			input.columnMap,
		);
		const existingImportIds = this.loadExistingImportIds(
			this.db,
			input.accountId,
		);
		const rows = this.classifyRows(
			input.fileType,
			candidates,
			existingImportIds,
		);
		return { columns, rows };
	}

	commit(budgetId: string, input: ImportCommitInput): ImportCommitResponse {
		const { account, currency } = this.getAccountAndCurrency(
			budgetId,
			input.accountId,
		);
		if (account.closed) {
			throw new ImportServiceError(
				409,
				"Cannot import transactions into a closed account",
			);
		}

		const { candidates } = this.validateBoundsAndParse(
			input.fileType,
			input.contents,
			currency,
			input.columnMap,
		);

		return this.db.transaction(
			(tx) => {
				const currentAccount = tx
					.select({
						id: financialAccount.id,
						budgetId: financialAccount.budgetId,
						closed: financialAccount.closed,
					})
					.from(financialAccount)
					.where(
						and(
							eq(financialAccount.id, input.accountId),
							eq(financialAccount.budgetId, budgetId),
						),
					)
					.get();
				if (!currentAccount) {
					throw new ImportServiceError(404, "Account not found in budget");
				}
				if (currentAccount.closed) {
					throw new ImportServiceError(
						409,
						"Cannot import transactions into a closed account",
					);
				}

				const existingImportIds = this.loadExistingImportIds(
					tx,
					input.accountId,
				);
				const rows = this.classifyRows(
					input.fileType,
					candidates,
					existingImportIds,
				);

				// Transaction Rules and the Payee fallback run on newly ingested
				// rows only; duplicates were skipped above, so a re-import never
				// runs them again.
				const ruleSet = loadBudgetRuleSet(tx, budgetId);

				let importedCount = 0;
				let duplicateCount = 0;
				let invalidCount = 0;
				const now = new Date();

				for (const row of rows) {
					if (row.status === "invalid") {
						invalidCount++;
						continue;
					}
					if (row.status === "duplicate") {
						duplicateCount++;
						continue;
					}
					if (
						row.date === null ||
						row.amount === null ||
						row.importId === null
					) {
						invalidCount++;
						continue;
					}

					const trimmedName = row.payeeName?.trim();
					const evaluation = ruleSet.evaluate({
						accountId: input.accountId,
						amount: row.amount,
						originalStatement: row.originalStatement,
						payee: trimmedName
							? resolveRulePayeeName(ruleSet.catalog, trimmedName)
							: null,
						categoryId: null,
						isSplit: false,
						transferAccountId: null,
						memo: row.memo,
						tagIds: [],
						isHidden: false,
						reviewStatus: "needs_review",
						reviewerId: null,
						entryKind: "normal",
					});
					const result = evaluation.after;

					// The Payee is created only once the cascade settles, so a raw
					// statement a rule renamed never becomes a Payee.
					let payeeId = result.payee?.id ?? null;
					if (result.payee && payeeId === null) {
						payeeId = generateId();
						tx.insert(payee)
							.values({
								id: payeeId,
								budgetId,
								name: result.payee.name,
								autoCategoryId: null,
								createdAt: now,
								updatedAt: now,
							})
							.run();
						addCatalogPayee(ruleSet.catalog, {
							id: payeeId,
							name: result.payee.name,
							autoCategoryId: null,
						});
					}

					const transactionId = generateId();
					tx.insert(transaction)
						.values({
							id: transactionId,
							accountId: input.accountId,
							date: row.date,
							amount: row.amount,
							payeeId,
							categoryId: result.categoryId,
							memo: result.memo,
							originalStatement: row.originalStatement,
							cleared: false,
							reconciled: false,
							reviewStatus: result.reviewStatus,
							reviewerId: result.reviewerId,
							isHidden: result.isHidden,
							entryKind: "normal",
							importId: row.importId,
							createdAt: now,
							updatedAt: now,
						})
						.run();
					if (result.tagIds.length > 0) {
						tx.insert(transactionTag)
							.values(result.tagIds.map((tagId) => ({ transactionId, tagId })))
							.run();
					}
					if (result.splitLines) {
						writeRuleSplitLines(tx, transactionId, result.splitLines);
					}
					if (result.transferAccountId !== null) {
						linkTransferCounterpart(
							tx,
							{
								id: transactionId,
								accountId: input.accountId,
								date: row.date,
								amount: row.amount,
								memo: result.memo,
								reviewStatus: result.reviewStatus,
								reviewerId: result.reviewerId,
								isHidden: result.isHidden,
							},
							result.transferAccountId,
						);
					}

					importedCount++;
				}

				return {
					importedCount,
					duplicateCount,
					invalidCount,
				};
			},
			{ behavior: "immediate" },
		);
	}
}

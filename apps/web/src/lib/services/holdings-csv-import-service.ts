import { eq } from "drizzle-orm";
import { investmentHolding } from "@/db/schema";
import {
	type BudgetRole,
	INVESTMENT_ASSET_CLASS_LABELS,
	INVESTMENT_ASSET_CLASSES,
	type InvestmentAssetClass,
	isIsoCurrencyCode,
	type Minor,
} from "@/lib/contracts/common";
import {
	createHoldingInputSchema,
	HOLDINGS_CSV_REQUIRED_COLUMNS,
	type HoldingsCsvImportResult,
	type HoldingsCsvInput,
	type HoldingsCsvPreview,
	type HoldingsCsvPreviewRow,
	holdingsCsvInputSchema,
} from "@/lib/contracts/investments";
import { generateId } from "@/lib/id";
import { normalizeDecimalString } from "@/lib/investments/decimal";
import {
	changeHolding,
	type HoldingValues,
	newHolding,
} from "@/lib/investments/holding-change";
import type { InvestmentValuationResolvers } from "@/lib/investments/resolvers";
import type { HoldingRow } from "@/lib/investments/valuation";
import { createInvestmentValuationResolvers } from "@/lib/market-data/fx-cache";
import type { FxRateRefresher } from "@/lib/market-data/fx-rate-service";
import { createFxRateService } from "@/lib/market-data/fx-runtime";
import {
	ImportServiceError,
	MAX_IMPORT_BYTES,
	MAX_IMPORT_ROWS,
	parseCsv,
	parseImportAmount,
} from "./import-service";
import {
	buildInvestmentAccountDetail,
	type InvestmentServiceDeps,
	InvestmentServiceError,
	requireInvestmentAccount,
	requireOpenInvestmentAccount,
	touchAccount,
} from "./investment-service";
import {
	type DbExecutor,
	type LedgerDb,
	ledgerInput,
	requireBudget,
	requireWriteRole,
} from "./payee-service";

const ASSET_CLASS_BY_TEXT = new Map<string, InvestmentAssetClass>(
	INVESTMENT_ASSET_CLASSES.flatMap((assetClass) => [
		[assetClass, assetClass] as const,
		[
			INVESTMENT_ASSET_CLASS_LABELS[assetClass].toLowerCase(),
			assetClass,
		] as const,
	]),
);

const MAX_ERRORS_IN_MESSAGE = 5;

function normalizeHeader(header: string): string {
	return header.trim().toLowerCase().replace(/\s+/g, "_");
}

function readRows(contents: string): string[][] {
	if (Buffer.byteLength(contents, "utf8") > MAX_IMPORT_BYTES) {
		throw new InvestmentServiceError(
			413,
			`CSV file exceeds maximum size of ${MAX_IMPORT_BYTES} bytes`,
		);
	}
	try {
		return parseCsv(contents, { maxDataRows: MAX_IMPORT_ROWS });
	} catch (error) {
		if (error instanceof ImportServiceError) {
			throw new InvestmentServiceError(400, error.message);
		}
		throw error;
	}
}

/** CSV column for each Holding input field, as row errors name them. */
const COLUMN_LABELS: Record<string, string> = {
	symbol: "Symbol",
	name: "Name",
	assetClass: "Asset class",
	quantity: "Quantity",
	averageCostBasis: "Average cost basis",
	quoteCurrency: "Quote currency",
	manualPrice: "Manual price",
};

/**
 * Converts an amount cell to minor units. Unparseable text becomes `NaN` so
 * the Holding contract schema rejects it; the error never echoes the cell,
 * which keeps amounts out of the preview under Hide Amounts.
 */
function readAmount(raw: string, currency: string): Minor {
	return parseImportAmount(raw, currency) ?? Number.NaN;
}

function issueMessage(issue: {
	path: readonly PropertyKey[];
	code: string;
	message: string;
}): string {
	const field = String(issue.path[0] ?? "");
	const label = COLUMN_LABELS[field] ?? "Row";
	const message =
		issue.code === "invalid_type" ? "is not a valid amount" : issue.message;
	return message.toLowerCase().includes(label.toLowerCase())
		? message
		: `${label}: ${message}`;
}

/** The Holding contract for a CSV row, which always states its currency. */
const holdingsCsvRowSchema = createHoldingInputSchema.required({
	quoteCurrency: true,
});

/** What a valid row writes: a new Holding when `holdingId` is `null`. */
interface HoldingWrite {
	holdingId: string | null;
	holding: HoldingValues;
}

interface DecidedRow {
	row: HoldingsCsvPreviewRow;
	/** `null` when the row has errors. */
	write: HoldingWrite | null;
}

/**
 * Decide every row of a Holdings CSV against the account's current Holdings.
 * Rows whose symbol matches an existing Holding update it; the rest create one.
 */
function previewRows(
	db: DbExecutor,
	accountId: string,
	contents: string,
): DecidedRow[] {
	const parsedRows = readRows(contents);
	if (parsedRows.length < 2) {
		throw new InvestmentServiceError(
			400,
			`CSV must include a header row (${HOLDINGS_CSV_REQUIRED_COLUMNS.join(",")}) and at least one holding row`,
		);
	}
	const header = parsedRows[0].map(normalizeHeader);
	const missing = HOLDINGS_CSV_REQUIRED_COLUMNS.filter(
		(column) => !header.includes(column),
	);
	if (missing.length > 0) {
		throw new InvestmentServiceError(
			400,
			`CSV header is missing required column${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}`,
		);
	}
	const column = (name: string) => header.indexOf(name);
	const cell = (row: string[], name: string) => {
		const index = column(name);
		return index === -1 ? "" : (row[index] ?? "").trim();
	};

	const existingBySymbol = new Map<string, HoldingRow[]>();
	for (const holding of db
		.select()
		.from(investmentHolding)
		.where(eq(investmentHolding.accountId, accountId))
		.all()) {
		if (!holding.symbol) continue;
		const matches = existingBySymbol.get(holding.symbol) ?? [];
		matches.push(holding);
		existingBySymbol.set(holding.symbol, matches);
	}

	const firstRowBySymbol = new Map<string, number>();
	const rows: DecidedRow[] = [];
	for (let i = 1; i < parsedRows.length; i++) {
		const row = parsedRows[i];
		const rowNumber = i + 1;

		const rawSymbol = cell(row, "symbol");
		const rawAssetClass = cell(row, "asset_class");
		const rawCurrency = cell(row, "quote_currency");
		// Amount cells are parsed in the row's currency so its exponent applies.
		const amountCurrency = isIsoCurrencyCode(rawCurrency.toUpperCase())
			? rawCurrency.toUpperCase()
			: "USD";
		const rawManualPrice = cell(row, "manual_price");
		const symbolKey = rawSymbol ? rawSymbol.toUpperCase() : null;
		const matches = symbolKey ? (existingBySymbol.get(symbolKey) ?? []) : [];
		const existing = matches.length === 1 ? matches[0] : null;
		const manualPriceInput = rawManualPrice
			? readAmount(rawManualPrice, amountCurrency)
			: null;

		// Validate the row with the Holding contract, as createHolding does.
		const result = holdingsCsvRowSchema.safeParse({
			symbol: rawSymbol,
			name: cell(row, "name"),
			assetClass:
				ASSET_CLASS_BY_TEXT.get(rawAssetClass.toLowerCase()) ?? rawAssetClass,
			quantity: cell(row, "quantity"),
			averageCostBasis: readAmount(
				cell(row, "average_cost_basis"),
				amountCurrency,
			),
			quoteCurrency: rawCurrency,
			manualPrice: manualPriceInput,
		});
		const errors: string[] = result.success
			? []
			: result.error.issues.map((issue) =>
					issue.path[0] === "assetClass"
						? `Unsupported asset class "${rawAssetClass}"`
						: issueMessage(issue),
				);
		const parsed = result.success ? result.data : null;
		const symbol = parsed ? (parsed.symbol ?? null) : symbolKey;
		const manualPrice = parsed?.manualPrice ?? null;

		let holding: HoldingValues | null = null;
		if (parsed) {
			const stated = {
				symbol,
				name: parsed.name,
				assetClass: parsed.assetClass,
				quantity: parsed.quantity,
				averageCostBasis: parsed.averageCostBasis,
				quoteCurrency: parsed.quoteCurrency,
				// A price switches the Holding to manual pricing. A blank cell states
				// nothing, so an update keeps its own price.
				...(manualPrice !== null && {
					manualPrice,
					pricingSource: "manual" as const,
				}),
			};
			const decision = existing
				? changeHolding(existing, stated)
				: newHolding(stated);
			if (decision.ok) {
				holding = decision.holding;
			} else {
				errors.push(
					existing
						? decision.refusal
						: `${decision.refusal} (custom holdings have no symbol)`,
				);
			}
		}

		if (symbolKey) {
			const earlier = firstRowBySymbol.get(symbolKey);
			if (earlier !== undefined) {
				errors.push(`Symbol ${symbolKey} already appears on row ${earlier}`);
			} else {
				firstRowBySymbol.set(symbolKey, rowNumber);
			}
			if (matches.length > 1) {
				errors.push(
					`Symbol ${symbolKey} matches ${matches.length} existing holdings; edit them by hand`,
				);
			}
		}

		const write =
			holding && errors.length === 0
				? { holdingId: existing?.id ?? null, holding }
				: null;
		rows.push({
			row: {
				rowNumber,
				action: write ? (existing ? "update" : "create") : null,
				holdingId: write?.holdingId ?? null,
				symbol,
				name: parsed?.name ?? cell(row, "name"),
				assetClass: parsed?.assetClass ?? null,
				quantity: parsed ? normalizeDecimalString(parsed.quantity) : null,
				averageCostBasis: parsed?.averageCostBasis ?? null,
				quoteCurrency: parsed?.quoteCurrency ?? null,
				manualPrice,
				errors,
			},
			write,
		});
	}
	return rows;
}

/** The one account guard behind both preview and commit. */
function requireImportableAccount(
	db: DbExecutor,
	budgetId: string,
	accountId: string,
): string {
	requireBudget(db, budgetId);
	requireOpenInvestmentAccount(
		requireInvestmentAccount(db, budgetId, accountId),
	);
	return accountId;
}

/** Every row's write. Refuses a file with any row error, naming the first few. */
function requireWrites(decided: DecidedRow[]): HoldingWrite[] {
	const failed = decided.flatMap(({ row, write }) => (write ? [] : [row]));
	if (failed.length > 0) {
		const shown = failed
			.slice(0, MAX_ERRORS_IN_MESSAGE)
			.map((row) => `Row ${row.rowNumber}: ${row.errors.join(", ")}`)
			.join("; ");
		const more =
			failed.length > MAX_ERRORS_IN_MESSAGE
				? ` (+${failed.length - MAX_ERRORS_IN_MESSAGE} more)`
				: "";
		throw new InvestmentServiceError(
			400,
			`Invalid Holdings CSV: ${shown}${more}`,
		);
	}
	return decided.flatMap(({ write }) => write ?? []);
}

/**
 * Previews and imports **Holdings** from CSV into an **Investment Account**.
 * Every row is validated before anything is written, and the import commits
 * in one DB transaction, so a failing file leaves the account untouched. A
 * commit caches today's FX rates for the file's currencies before that
 * transaction, as InvestmentService's writes do.
 */
export class HoldingsCsvImportService {
	private readonly resolvers: InvestmentValuationResolvers;
	private readonly fxRates: FxRateRefresher;

	constructor(
		private readonly db: LedgerDb,
		{
			resolvers,
			fxRates,
		}: Pick<InvestmentServiceDeps, "resolvers" | "fxRates"> = {},
	) {
		this.resolvers = resolvers ?? createInvestmentValuationResolvers(db);
		this.fxRates = fxRates ?? createFxRateService(db);
	}

	preview(
		budgetId: string,
		accountId: string,
		draft: HoldingsCsvInput,
		actorRole: BudgetRole,
	): HoldingsCsvPreview {
		requireWriteRole(actorRole);
		const { contents } = ledgerInput(holdingsCsvInputSchema, draft);
		const rows = previewRows(
			this.db,
			requireImportableAccount(this.db, budgetId, accountId),
			contents,
		).map(({ row }) => row);
		return {
			rows,
			createCount: rows.filter((row) => row.action === "create").length,
			updateCount: rows.filter((row) => row.action === "update").length,
			errorCount: rows.filter((row) => row.errors.length > 0).length,
		};
	}

	async commit(
		budgetId: string,
		accountId: string,
		draft: HoldingsCsvInput,
		actorRole: BudgetRole,
	): Promise<HoldingsCsvImportResult> {
		requireWriteRole(actorRole);
		const { contents } = ledgerInput(holdingsCsvInputSchema, draft);

		const checked = requireWrites(
			previewRows(
				this.db,
				requireImportableAccount(this.db, budgetId, accountId),
				contents,
			),
		);
		await this.fxRates.refreshBudgetRates(
			budgetId,
			checked.map(({ holding }) => holding.quoteCurrency),
		);
		return this.db.transaction(
			(tx) => {
				const writes = requireWrites(
					previewRows(
						tx,
						requireImportableAccount(tx, budgetId, accountId),
						contents,
					),
				);

				for (const { holdingId, holding } of writes) {
					if (holdingId === null) {
						tx.insert(investmentHolding)
							.values({ id: generateId(), accountId, ...holding })
							.run();
					} else {
						tx.update(investmentHolding)
							.set({ ...holding, updatedAt: new Date() })
							.where(eq(investmentHolding.id, holdingId))
							.run();
					}
				}
				touchAccount(tx, accountId);
				// Valuing the account now rolls the import back if it overflows.
				buildInvestmentAccountDetail(tx, budgetId, accountId, this.resolvers);

				const createdCount = writes.filter(
					({ holdingId }) => holdingId === null,
				).length;
				return {
					importedCount: writes.length,
					createdCount,
					updatedCount: writes.length - createdCount,
				};
			},
			{ behavior: "immediate" },
		);
	}
}

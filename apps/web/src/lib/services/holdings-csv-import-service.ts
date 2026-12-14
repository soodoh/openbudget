import { eq } from "drizzle-orm";
import { investmentHolding } from "@/db/schema";
import {
	type BudgetRole,
	INVESTMENT_ASSET_CLASS_LABELS,
	INVESTMENT_ASSET_CLASSES,
	type InvestmentAssetClass,
	type Minor,
} from "@/lib/contracts/common";
import {
	HOLDINGS_CSV_REQUIRED_COLUMNS,
	type HoldingsCsvImportResult,
	type HoldingsCsvInput,
	type HoldingsCsvPreview,
	type HoldingsCsvPreviewRow,
	holdingsCsvInputSchema,
	isValidHoldingQuantity,
	manualPriceRefusal,
} from "@/lib/contracts/investments";
import { generateId } from "@/lib/id";
import { normalizeDecimalString } from "@/lib/investments/decimal";
import {
	defaultInvestmentValuationResolvers,
	type InvestmentValuationResolvers,
} from "@/lib/investments/resolvers";
import {
	ImportServiceError,
	MAX_IMPORT_BYTES,
	MAX_IMPORT_ROWS,
	parseCsv,
	parseImportAmount,
} from "./import-service";
import {
	buildInvestmentAccountDetail,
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

const ISO_CURRENCIES: ReadonlySet<string> = new Set(
	Intl.supportedValuesOf("currency"),
);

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

function parseMoney(raw: string, currency: string | null): Minor | null {
	const amount = parseImportAmount(raw, currency ?? "USD");
	return amount === null || amount < 0 ? null : amount;
}

/**
 * Validate every row of a Holdings CSV against the account's current Holdings.
 * Rows whose symbol matches an existing Holding update it; the rest create one.
 */
function previewRows(
	db: DbExecutor,
	accountId: string,
	contents: string,
): HoldingsCsvPreview {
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

	const existingBySymbol = new Map<string, string[]>();
	for (const holding of db
		.select({ id: investmentHolding.id, symbol: investmentHolding.symbol })
		.from(investmentHolding)
		.where(eq(investmentHolding.accountId, accountId))
		.all()) {
		if (!holding.symbol) continue;
		const ids = existingBySymbol.get(holding.symbol) ?? [];
		ids.push(holding.id);
		existingBySymbol.set(holding.symbol, ids);
	}

	const firstRowBySymbol = new Map<string, number>();
	const rows: HoldingsCsvPreviewRow[] = [];
	for (let i = 1; i < parsedRows.length; i++) {
		const row = parsedRows[i];
		const rowNumber = i + 1;
		const errors: string[] = [];

		const rawSymbol = cell(row, "symbol");
		const symbol = rawSymbol ? rawSymbol.toUpperCase() : null;
		if (symbol && symbol.length > 32) {
			errors.push("Symbol must be 32 characters or fewer");
		}

		const name = cell(row, "name");
		if (!name) errors.push("Name is required");
		else if (name.length > 120)
			errors.push("Name must be 120 characters or fewer");

		const rawAssetClass = cell(row, "asset_class");
		const assetClass =
			ASSET_CLASS_BY_TEXT.get(rawAssetClass.toLowerCase()) ?? null;
		if (!assetClass) {
			errors.push(`Unsupported asset class "${rawAssetClass}"`);
		}

		const rawQuantity = cell(row, "quantity");
		const quantity = isValidHoldingQuantity(rawQuantity)
			? normalizeDecimalString(rawQuantity)
			: null;
		if (quantity === null) {
			errors.push(
				`Invalid quantity "${rawQuantity}": use a non-negative decimal with up to 18 decimal places`,
			);
		}

		const rawCurrency = cell(row, "quote_currency").toUpperCase();
		const quoteCurrency = ISO_CURRENCIES.has(rawCurrency) ? rawCurrency : null;
		if (!quoteCurrency) {
			errors.push(`Invalid ISO 4217 quote currency "${rawCurrency}"`);
		}

		const rawCost = cell(row, "average_cost_basis");
		const averageCostBasis = parseMoney(rawCost, quoteCurrency);
		if (averageCostBasis === null) {
			errors.push(
				`Invalid average cost basis "${rawCost}": use a non-negative amount`,
			);
		}

		const rawManualPrice = cell(row, "manual_price");
		const manualPrice = rawManualPrice
			? parseMoney(rawManualPrice, quoteCurrency)
			: null;
		if (rawManualPrice && manualPrice === null) {
			errors.push(
				`Invalid manual price "${rawManualPrice}": use a non-negative amount`,
			);
		}

		let action: HoldingsCsvPreviewRow["action"] = null;
		let holdingId: string | null = null;
		if (symbol) {
			const earlier = firstRowBySymbol.get(symbol);
			if (earlier !== undefined) {
				errors.push(`Symbol ${symbol} already appears on row ${earlier}`);
			} else {
				firstRowBySymbol.set(symbol, rowNumber);
			}
			const matches = existingBySymbol.get(symbol) ?? [];
			if (matches.length > 1) {
				errors.push(
					`Symbol ${symbol} matches ${matches.length} existing holdings; edit them by hand`,
				);
			}
			holdingId = matches.length === 1 ? matches[0] : null;
		} else if (!rawManualPrice) {
			const refusal = manualPriceRefusal("manual", null);
			if (refusal) errors.push(`${refusal} (custom holdings have no symbol)`);
		}
		if (errors.length === 0) {
			action = holdingId ? "update" : "create";
		}

		rows.push({
			rowNumber,
			action,
			holdingId: errors.length === 0 ? holdingId : null,
			symbol,
			name,
			assetClass,
			quantity,
			averageCostBasis,
			quoteCurrency,
			manualPrice,
			errors,
		});
	}

	return {
		rows,
		createCount: rows.filter((row) => row.action === "create").length,
		updateCount: rows.filter((row) => row.action === "update").length,
		errorCount: rows.filter((row) => row.errors.length > 0).length,
	};
}

/**
 * Previews and imports **Holdings** from CSV into an **Investment Account**.
 * Every row is validated before anything is written, and the import commits
 * in one DB transaction, so a failing file leaves the account untouched.
 */
export class HoldingsCsvImportService {
	constructor(
		private readonly db: LedgerDb,
		private readonly resolvers: InvestmentValuationResolvers = defaultInvestmentValuationResolvers,
	) {}

	preview(
		budgetId: string,
		accountId: string,
		draft: HoldingsCsvInput,
		actorRole: BudgetRole,
	): HoldingsCsvPreview {
		requireWriteRole(actorRole);
		const { contents } = ledgerInput(holdingsCsvInputSchema, draft);
		requireBudget(this.db, budgetId);
		requireInvestmentAccount(this.db, budgetId, accountId);
		return previewRows(this.db, accountId, contents);
	}

	commit(
		budgetId: string,
		accountId: string,
		draft: HoldingsCsvInput,
		actorRole: BudgetRole,
	): HoldingsCsvImportResult {
		requireWriteRole(actorRole);
		const { contents } = ledgerInput(holdingsCsvInputSchema, draft);

		return this.db.transaction(
			(tx) => {
				requireBudget(tx, budgetId);
				const account = requireInvestmentAccount(tx, budgetId, accountId);
				requireOpenInvestmentAccount(account);
				const preview = previewRows(tx, accountId, contents);
				const failed = preview.rows.filter((row) => row.errors.length > 0);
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

				for (const row of preview.rows) {
					const values = {
						symbol: row.symbol,
						name: row.name,
						assetClass: row.assetClass ?? "other",
						quantity: row.quantity ?? "0",
						averageCostBasis: row.averageCostBasis ?? 0,
						quoteCurrency: row.quoteCurrency ?? "USD",
					};
					const pricing =
						row.manualPrice !== null
							? {
									pricingSource: "manual" as const,
									manualPrice: row.manualPrice,
								}
							: null;
					if (row.action === "update" && row.holdingId) {
						tx.update(investmentHolding)
							.set({ ...values, ...pricing, updatedAt: new Date() })
							.where(eq(investmentHolding.id, row.holdingId))
							.run();
					} else {
						tx.insert(investmentHolding)
							.values({
								id: generateId(),
								accountId,
								...values,
								pricingSource: pricing?.pricingSource ?? "market",
								manualPrice: pricing?.manualPrice ?? null,
							})
							.run();
					}
				}
				touchAccount(tx, accountId);
				// Valuing the account now rolls the import back if it overflows.
				buildInvestmentAccountDetail(tx, budgetId, accountId, this.resolvers);

				return {
					importedCount: preview.rows.length,
					createdCount: preview.createCount,
					updatedCount: preview.updateCount,
				};
			},
			{ behavior: "immediate" },
		);
	}
}

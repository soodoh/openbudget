import { beforeEach, describe, expect, it } from "vitest";
import { budget, user } from "@/db/schema";
import { AccountService } from "@/lib/services/account-service";
import { HoldingsCsvImportService } from "@/lib/services/holdings-csv-import-service";
import {
	MAX_IMPORT_BYTES,
	MAX_IMPORT_ROWS,
} from "@/lib/services/import-service";
import { InvestmentService } from "@/lib/services/investment-service";
import { createTestDb } from "../test-utils";

/** These tests value from cached FX rates only; fx-rate-service.test.ts covers fetching. */
const noFx = { refreshBudgetRates: async () => {} };

const HEADER =
	"symbol,name,asset_class,quantity,average_cost_basis,quote_currency,manual_price";

describe("HoldingsCsvImportService", () => {
	let db: ReturnType<typeof createTestDb>;
	let investments: InvestmentService;
	let importer: HoldingsCsvImportService;
	let accountId: string;
	let vtiId: string;

	beforeEach(async () => {
		db = createTestDb();
		investments = new InvestmentService(db, { fxRates: noFx });
		importer = new HoldingsCsvImportService(db, { fxRates: noFx });
		db.insert(user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(budget)
			.values({
				id: "b1",
				name: "Budget",
				currency: "USD",
				mode: "zero_based",
				createdBy: "owner",
			})
			.run();
		accountId = new AccountService(db).create(
			"b1",
			{ name: "Brokerage", type: "inv_brokerage" },
			"owner",
		).id;
		vtiId = (
			await investments.createHolding(
				"b1",
				accountId,
				{
					symbol: "VTI",
					name: "Vanguard Total Stock",
					assetClass: "us_equity",
					quantity: "1",
					averageCostBasis: 20_000,
					pricingSource: "manual",
					manualPrice: 21_000,
				},
				"owner",
			)
		).id;
	});

	const csv = (...rows: string[]) => [HEADER, ...rows].join("\n");

	it("previews then atomically upserts matching symbols and creates new and custom holdings", async () => {
		const contents = csv(
			"vti,Vanguard Total Stock Market,us_equity,12.345678,220.50,USD,",
			"BTC,Bitcoin,crypto,0.12345678,60000,usd,80000.00",
			",Stable Value Fund,fixed_income,100,10.00,USD,10.50",
			'SAP,SAP SE,International Equity,3,"1,234.50",EUR,',
		);

		const preview = importer.preview("b1", accountId, { contents }, "editor");
		expect(preview).toMatchObject({
			createCount: 3,
			updateCount: 1,
			errorCount: 0,
		});
		expect(preview.rows[0]).toMatchObject({
			rowNumber: 2,
			action: "update",
			holdingId: vtiId,
			symbol: "VTI",
			quantity: "12.345678",
			averageCostBasis: 22_050,
			quoteCurrency: "USD",
			manualPrice: null,
			errors: [],
		});
		expect(preview.rows[3]).toMatchObject({
			assetClass: "intl_equity",
			averageCostBasis: 123_450,
			quoteCurrency: "EUR",
		});
		// Preview writes nothing
		expect(await investments.listHoldings("b1", accountId)).toHaveLength(1);

		const result = await importer.commit(
			"b1",
			accountId,
			{ contents },
			"editor",
		);
		expect(result).toEqual({
			importedCount: 4,
			createdCount: 3,
			updatedCount: 1,
		});

		const holdings = await investments.listHoldings("b1", accountId);
		expect(holdings).toHaveLength(4);
		const bySymbol = new Map(holdings.map((h) => [h.symbol, h]));
		expect(bySymbol.get("VTI")).toMatchObject({
			id: vtiId,
			name: "Vanguard Total Stock Market",
			quantity: "12.345678",
			averageCostBasis: 22_050,
			// No manual_price on an update keeps the existing price
			pricingSource: "manual",
			manualPrice: 21_000,
		});
		expect(bySymbol.get("BTC")).toMatchObject({
			assetClass: "crypto",
			quantity: "0.12345678",
			averageCostBasis: 6_000_000,
			pricingSource: "manual",
			manualPrice: 8_000_000,
		});
		expect(bySymbol.get(null)).toMatchObject({
			name: "Stable Value Fund",
			pricingSource: "manual",
			manualPrice: 1_050,
		});
		expect(bySymbol.get("SAP")).toMatchObject({
			pricingSource: "market",
			manualPrice: null,
			quoteCurrency: "EUR",
		});
	});

	it("requires a new manual price when an update changes the quote currency of a manually priced holding", async () => {
		const acmeId = (
			await investments.createHolding(
				"b1",
				accountId,
				{
					symbol: "ACME",
					name: "Acme",
					assetClass: "intl_equity",
					quantity: "1",
					averageCostBasis: 1_500,
					quoteCurrency: "JPY",
					pricingSource: "manual",
					manualPrice: 2_000,
				},
				"owner",
			)
		).id;
		const findAcme = async () =>
			(await investments.listHoldings("b1", accountId)).find(
				(h) => h.id === acmeId,
			);

		const blankPrice = csv("ACME,Acme,intl_equity,1,15.00,USD,");
		const noPriceColumn = [
			"symbol,name,asset_class,quantity,average_cost_basis,quote_currency",
			"ACME,Acme,intl_equity,1,15.00,USD",
		].join("\n");
		for (const contents of [blankPrice, noPriceColumn]) {
			expect(
				importer.preview("b1", accountId, { contents }, "owner").rows[0],
			).toMatchObject({
				action: null,
				errors: ["Manual price is required when the quote currency changes"],
			});
			await expect(
				importer.commit("b1", accountId, { contents }, "owner"),
			).rejects.toThrow(
				expect.objectContaining({
					status: 400,
					message: expect.stringMatching(/Row 2: Manual price is required/),
				}),
			);
			expect(await findAcme()).toMatchObject({
				quoteCurrency: "JPY",
				manualPrice: 2_000,
			});
		}

		await importer.commit(
			"b1",
			accountId,
			{ contents: csv("ACME,Acme,intl_equity,1,15.00,USD,20.00") },
			"owner",
		);
		expect(await findAcme()).toMatchObject({
			quoteCurrency: "USD",
			manualPrice: 2_000,
		});
	});

	it("changes the quote currency without a manual price when the holding has none", async () => {
		await investments.createHolding(
			"b1",
			accountId,
			{
				symbol: "SAP",
				name: "SAP SE",
				assetClass: "intl_equity",
				quantity: "3",
				averageCostBasis: 10_000,
				quoteCurrency: "EUR",
			},
			"owner",
		);
		const contents = csv("SAP,SAP SE,intl_equity,3,110.00,USD,");
		await importer.commit("b1", accountId, { contents }, "owner");
		expect(
			(await investments.listHoldings("b1", accountId)).find(
				(h) => h.symbol === "SAP",
			),
		).toMatchObject({ quoteCurrency: "USD", manualPrice: null });
	});

	it("reports row-numbered errors and writes nothing when any row is invalid", async () => {
		const contents = csv(
			"AAPL,Apple,us_equity,10,150.00,USD,",
			"BAD1,Bad Qty,us_equity,1.5e3,10,USD,",
			"BAD2,Bad Class,stocks,1,10,USD,",
			"BAD3,Bad Currency,us_equity,1,10,XYZ,",
			"BAD4,Negative Cost,us_equity,1,-10,USD,",
			",No Price Custom,other,1,10,USD,",
			"AAPL,Duplicate,us_equity,1,10,USD,",
			"BAD5,,us_equity,1,10,USD,",
		);

		const preview = importer.preview("b1", accountId, { contents }, "owner");
		expect(preview.errorCount).toBe(7);
		expect(preview.rows[0].errors).toEqual([]);
		expect(preview.rows.slice(1).map((row) => row.rowNumber)).toEqual([
			3, 4, 5, 6, 7, 8, 9,
		]);
		expect(preview.rows[1].errors[0]).toMatch(/quantity/i);
		expect(preview.rows[2].errors[0]).toMatch(/asset class/i);
		expect(preview.rows[3].errors[0]).toMatch(/currency/i);
		expect(preview.rows[4].errors[0]).toMatch(/average cost basis/i);
		expect(preview.rows[5].errors[0]).toMatch(/manual price/i);
		expect(preview.rows[6].errors[0]).toMatch(/AAPL.*row 2/i);
		expect(preview.rows[7].errors[0]).toMatch(/name/i);
		expect(preview.rows[1].action).toBeNull();
		// Row errors never echo amount or quantity cells (Hide Amounts)
		const errorText = preview.rows.flatMap((row) => row.errors).join(" | ");
		expect(errorText).not.toMatch(/1\.5e3|-10/);
		expect(
			importer.preview(
				"b1",
				accountId,
				{ contents: csv("XYZ,Bad Amount,us_equity,1,12abc,USD,") },
				"owner",
			).rows[0].errors,
		).toEqual(["Average cost basis: is not a valid amount"]);

		await expect(
			importer.commit("b1", accountId, { contents }, "owner"),
		).rejects.toThrow(
			expect.objectContaining({
				status: 400,
				message: expect.stringMatching(/Row 3: .*quantity/i),
			}),
		);
		expect(await investments.listHoldings("b1", accountId)).toHaveLength(1);
	});

	it("rejects missing headers, empty files, oversize files and too many rows", async () => {
		expect(() =>
			importer.preview(
				"b1",
				accountId,
				{ contents: "symbol,name,quantity\nA,B,1" },
				"owner",
			),
		).toThrow(
			expect.objectContaining({
				status: 400,
				message: expect.stringMatching(/asset_class/),
			}),
		);
		expect(() =>
			importer.preview("b1", accountId, { contents: HEADER }, "owner"),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(() =>
			importer.preview(
				"b1",
				accountId,
				{ contents: `${HEADER}\n${"x".repeat(MAX_IMPORT_BYTES)}` },
				"owner",
			),
		).toThrow(expect.objectContaining({ status: 413 }));
		const tooMany = Array.from(
			{ length: MAX_IMPORT_ROWS + 1 },
			(_, i) => `S${i},Name,other,1,1,USD,1`,
		);
		expect(() =>
			importer.preview("b1", accountId, { contents: csv(...tooMany) }, "owner"),
		).toThrow(
			expect.objectContaining({
				status: 400,
				message: expect.stringMatching(/maximum/),
			}),
		);
	});

	it("refuses Viewer previews and commits (403), non-investment accounts (422) and closed accounts in preview and commit (409)", async () => {
		const contents = csv("AAPL,Apple,us_equity,10,150.00,USD,");
		await expect(
			importer.commit("b1", accountId, { contents }, "viewer"),
		).rejects.toThrow(expect.objectContaining({ status: 403 }));
		expect(() =>
			importer.preview("b1", accountId, { contents }, "viewer"),
		).toThrow(expect.objectContaining({ status: 403 }));

		const accounts = new AccountService(db);
		const checking = accounts.create(
			"b1",
			{ name: "Checking", type: "checking" },
			"owner",
		);
		expect(() =>
			importer.preview("b1", checking.id, { contents }, "owner"),
		).toThrow(expect.objectContaining({ status: 422 }));

		accounts.update("b1", accountId, { closed: true }, "owner");
		// Preview runs the same account guard as commit
		expect(() =>
			importer.preview("b1", accountId, { contents }, "owner"),
		).toThrow(expect.objectContaining({ status: 409 }));
		await expect(
			importer.commit("b1", accountId, { contents }, "owner"),
		).rejects.toThrow(expect.objectContaining({ status: 409 }));
		expect(await investments.listHoldings("b1", accountId)).toHaveLength(1);
	});
});

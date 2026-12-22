import { describe, expect, it } from "vitest";
import {
	changeHolding,
	type HoldingChange,
	type HoldingValues,
	type NewHolding,
	newHolding,
} from "@/lib/investments/holding-change";

const MANUAL_PRICE_REQUIRED =
	"Manual price is required when pricing source is manual";
const MANUAL_PRICE_RESTATED =
	"Manual price is required when the quote currency changes";
const COST_BASIS_RESTATED =
	"Average cost basis is required when the quote currency changes";

describe("newHolding", () => {
	const required: NewHolding = {
		name: "Vanguard Total Stock",
		assetClass: "us_equity",
		quantity: "10",
		averageCostBasis: 12_000,
		quoteCurrency: "USD",
	};

	it("completes unstated fields and normalizes the quantity", () => {
		expect(
			newHolding({ ...required, symbol: "VTI", quantity: "0012.3400" }),
		).toEqual({
			ok: true,
			holding: {
				symbol: "VTI",
				name: "Vanguard Total Stock",
				assetClass: "us_equity",
				quantity: "12.34",
				averageCostBasis: 12_000,
				quoteCurrency: "USD",
				pricingSource: "market",
				manualPrice: null,
				externalHoldingId: null,
			},
		});
		expect(newHolding({ ...required, manualPrice: 15_000 })).toMatchObject({
			ok: true,
			holding: { symbol: null, manualPrice: 15_000 },
		});
	});

	it.each<[string, Partial<NewHolding>, string]>([
		["a symbol and no price", { symbol: "VTI" }, "market"],
		["a symbol and a price", { symbol: "VTI", manualPrice: 15_000 }, "manual"],
		["a symbol and a zero price", { symbol: "VTI", manualPrice: 0 }, "manual"],
		["no symbol and a price", { symbol: null, manualPrice: 15_000 }, "manual"],
		[
			"an explicit market source with an override",
			{ symbol: "VTI", pricingSource: "market", manualPrice: 15_000 },
			"market",
		],
		[
			"an explicit market source with no symbol or price",
			{ symbol: null, pricingSource: "market" },
			"market",
		],
	])("prices a Holding with %s", (_case, stated, pricingSource) => {
		expect(newHolding({ ...required, ...stated })).toMatchObject({
			ok: true,
			holding: { pricingSource, manualPrice: stated.manualPrice ?? null },
		});
	});

	it.each<[string, Partial<NewHolding>]>([
		["an explicit manual source", { symbol: "VTI", pricingSource: "manual" }],
		["no symbol", {}],
	])("refuses %s without a manual price", (_case, stated) => {
		expect(newHolding({ ...required, ...stated })).toEqual({
			ok: false,
			refusal: MANUAL_PRICE_REQUIRED,
		});
	});
});

describe("changeHolding", () => {
	const manualUsd: HoldingValues = {
		symbol: "VTI",
		name: "Vanguard Total Stock",
		assetClass: "us_equity",
		quantity: "10.50",
		averageCostBasis: 12_000,
		quoteCurrency: "USD",
		pricingSource: "manual",
		manualPrice: 15_000,
		externalHoldingId: "ext-1",
	};
	const marketUsd: HoldingValues = {
		...manualUsd,
		pricingSource: "market",
		manualPrice: null,
	};

	describe("merging", () => {
		it("keeps unstated and undefined fields, including the stored quantity text", () => {
			expect(changeHolding(manualUsd, {})).toEqual({
				ok: true,
				holding: manualUsd,
			});
			expect(
				changeHolding(manualUsd, {
					symbol: undefined,
					name: undefined,
					assetClass: undefined,
					quantity: undefined,
					averageCostBasis: undefined,
					quoteCurrency: undefined,
					pricingSource: undefined,
					manualPrice: undefined,
					externalHoldingId: undefined,
				}),
			).toEqual({ ok: true, holding: manualUsd });
		});

		it("applies every stated field and normalizes a stated quantity", () => {
			expect(
				changeHolding(manualUsd, {
					symbol: "BND",
					name: "Bonds",
					assetClass: "fixed_income",
					quantity: "007.10",
					averageCostBasis: 0,
					quoteCurrency: "EUR",
					pricingSource: "market",
					manualPrice: 0,
					externalHoldingId: "ext-2",
				}),
			).toEqual({
				ok: true,
				holding: {
					symbol: "BND",
					name: "Bonds",
					assetClass: "fixed_income",
					quantity: "7.1",
					averageCostBasis: 0,
					quoteCurrency: "EUR",
					pricingSource: "market",
					manualPrice: 0,
					externalHoldingId: "ext-2",
				},
			});
		});

		it("clears nullable fields stated as null", () => {
			expect(
				changeHolding(
					{ ...marketUsd, manualPrice: 15_000 },
					{ symbol: null, manualPrice: null, externalHoldingId: null },
				),
			).toEqual({
				ok: true,
				holding: { ...marketUsd, symbol: null, externalHoldingId: null },
			});
		});

		it("never infers a pricing source from a stated price", () => {
			expect(changeHolding(marketUsd, { manualPrice: 16_000 })).toEqual({
				ok: true,
				holding: { ...marketUsd, manualPrice: 16_000 },
			});
		});

		it.each<[string, HoldingValues, HoldingChange]>([
			["clearing a manual price", manualUsd, { manualPrice: null }],
			[
				"switching an unpriced Holding to manual",
				marketUsd,
				{ pricingSource: "manual" },
			],
		])("refuses %s", (_case, existing, change) => {
			expect(changeHolding(existing, change)).toEqual({
				ok: false,
				refusal: MANUAL_PRICE_REQUIRED,
			});
		});

		it("drops keys that are not Holding values", () => {
			const row = {
				...manualUsd,
				id: "h1",
				accountId: "a1",
				createdAt: new Date(0),
				updatedAt: new Date(0),
			};
			expect(changeHolding(row, { name: "Renamed" })).toEqual({
				ok: true,
				holding: { ...manualUsd, name: "Renamed" },
			});
		});
	});

	describe("changing the quote currency", () => {
		it.each<[string, HoldingValues, HoldingChange, string]>([
			[
				"the manual price first",
				manualUsd,
				{ quoteCurrency: "JPY" },
				MANUAL_PRICE_RESTATED,
			],
			[
				"then the average cost basis",
				manualUsd,
				{ quoteCurrency: "JPY", manualPrice: 22_000 },
				COST_BASIS_RESTATED,
			],
			[
				"the manual price when only the cost basis is restated",
				manualUsd,
				{ quoteCurrency: "JPY", averageCostBasis: 18_000 },
				MANUAL_PRICE_RESTATED,
			],
			[
				"the override of a market Holding",
				{ ...marketUsd, manualPrice: 15_000 },
				{ quoteCurrency: "JPY", averageCostBasis: 18_000 },
				MANUAL_PRICE_RESTATED,
			],
			[
				"a stored manual price of zero",
				{ ...manualUsd, manualPrice: 0 },
				{ quoteCurrency: "JPY", averageCostBasis: 18_000 },
				MANUAL_PRICE_RESTATED,
			],
			[
				"a non-zero cost basis with no manual price",
				marketUsd,
				{ quoteCurrency: "JPY" },
				COST_BASIS_RESTATED,
			],
			[
				"a price for manual pricing before either amount",
				manualUsd,
				{ quoteCurrency: "JPY", manualPrice: null },
				MANUAL_PRICE_REQUIRED,
			],
		])("requires %s", (_case, existing, change, refusal) => {
			expect(changeHolding(existing, change)).toEqual({ ok: false, refusal });
		});

		it.each<[string, HoldingValues, HoldingChange]>([
			[
				"both amounts restated",
				manualUsd,
				{ quoteCurrency: "JPY", manualPrice: 22_000, averageCostBasis: 18_000 },
			],
			[
				"both amounts restated as the same numbers",
				manualUsd,
				{ quoteCurrency: "JPY", manualPrice: 15_000, averageCostBasis: 12_000 },
			],
			[
				"no manual price and a zero cost basis",
				{ ...marketUsd, averageCostBasis: 0 },
				{ quoteCurrency: "JPY" },
			],
			[
				"the manual price cleared in a move to market pricing",
				manualUsd,
				{
					quoteCurrency: "JPY",
					pricingSource: "market",
					manualPrice: null,
					averageCostBasis: 18_000,
				},
			],
		])("accepts %s", (_case, existing, change) => {
			expect(changeHolding(existing, change)).toEqual({
				ok: true,
				holding: { ...existing, ...change },
			});
		});

		it.each([
			["USD", "USD"],
			["USD", "usd"],
			["usd", "USD"],
		])("treats %s restated as %s as no change", (stored, stated) => {
			expect(
				changeHolding(
					{ ...manualUsd, quoteCurrency: stored },
					{ quoteCurrency: stated },
				),
			).toMatchObject({
				ok: true,
				holding: { manualPrice: 15_000, averageCostBasis: 12_000 },
			});
		});
	});
});

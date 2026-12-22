import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { loadOnBudgetVisibleNormalLineItems } from "@/lib/services/ledger-line-items";
import { createTestDb } from "../test-utils";

describe("loadOnBudgetVisibleNormalLineItems", () => {
	let db: BunSQLiteDatabase<typeof schema>;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values(
				["alex", "sam"].map((id) => ({
					id,
					name: id,
					email: `${id}@example.com`,
				})),
			)
			.run();
		db.insert(schema.budget)
			.values({
				id: "budget",
				name: "Home",
				currency: "USD",
				mode: "zero_based",
				createdBy: "alex",
			})
			.run();
		db.insert(schema.financialAccount)
			.values({
				id: "checking",
				budgetId: "budget",
				name: "Checking",
				type: "checking",
				onBudget: true,
			})
			.run();
		db.insert(schema.payee)
			.values(
				["market", "pharmacy"].map((id) => ({
					id,
					budgetId: "budget",
					name: id,
				})),
			)
			.run();
		db.insert(schema.transaction)
			.values({
				id: "trip",
				accountId: "checking",
				date: "2026-03-14",
				amount: -3000,
				payeeId: "market",
				attributedUserId: "alex",
			})
			.run();
	});

	const load = () =>
		loadOnBudgetVisibleNormalLineItems(
			db,
			"budget",
			"2026-03-01",
			"2026-03-31",
		);

	function addSplit(
		id: string,
		values: {
			amount: number;
			payeeId: string | null;
			attributedUserId: string | null;
		},
	) {
		db.insert(schema.transactionSplit)
			.values({ id, transactionId: "trip", ...values })
			.run();
	}

	it("identifies the transaction, account, Payee and Member Attribution of an unsplit transaction", () => {
		expect(load()).toEqual([
			{
				transactionId: "trip",
				splitId: null,
				accountId: "checking",
				payeeId: "market",
				attributedUserId: "alex",
				goalId: null,
				goalLinkKind: null,
				date: "2026-03-14",
				createdAt: expect.any(Date),
				categoryId: null,
				amount: -3000,
				isCrossBoundaryTransfer: false,
			},
		]);
	});

	it("uses a split line's own Payee and Member Attribution", () => {
		addSplit("medicine", {
			amount: -3000,
			payeeId: "pharmacy",
			attributedUserId: "sam",
		});

		expect(load()).toEqual([
			expect.objectContaining({
				transactionId: "trip",
				splitId: "medicine",
				accountId: "checking",
				payeeId: "pharmacy",
				attributedUserId: "sam",
			}),
		]);
	});

	it("falls back to the parent's Payee for a split line without one, keeping a Shared line Shared", () => {
		addSplit("food", {
			amount: -3000,
			payeeId: null,
			attributedUserId: null,
		});

		expect(load()).toEqual([
			expect.objectContaining({
				transactionId: "trip",
				splitId: "food",
				accountId: "checking",
				payeeId: "market",
				attributedUserId: null,
			}),
		]);
	});
});

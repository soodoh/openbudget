import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { CategoryService } from "@/lib/services/category-service";
import {
	type IngestionOptions,
	ingestPostedRows,
	type PostedRow,
} from "@/lib/services/posted-row-ingestion";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

/**
 * The shared step file import and Bank Sync use to turn newly ingested posted
 * rows into ledger transactions: Transaction Rules, the Payee fallback, rule
 * splits, and Convert to Transfer counterparts.
 */
describe("ingestPostedRows", () => {
	let db: ReturnType<typeof createTestDb>;
	let ledger: TransactionService;
	let rules: TransactionRuleService;
	let coffeeId: string;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(schema.budget)
			.values({ id: "budget", name: "Household", createdBy: "owner" })
			.run();
		for (const [id, name] of [
			["checking", "Checking"],
			["savings", "Savings"],
		] as const) {
			db.insert(schema.financialAccount)
				.values({ id, budgetId: "budget", name, type: "checking" })
				.run();
		}
		const categories = new CategoryService(db);
		const group = categories.createGroup("budget", { name: "Monthly" });
		coffeeId = categories.createCategory("budget", group.id, {
			name: "Coffee",
		}).id;
		ledger = new TransactionService(db);
		rules = new TransactionRuleService(db);
	});

	const checking = { id: "checking", budgetId: "budget" };

	function row(overrides: Partial<PostedRow>): PostedRow {
		return {
			date: "2026-04-23",
			amount: -575,
			originalStatement: null,
			payeeName: null,
			memo: null,
			externalId: "bank:1",
			...overrides,
		};
	}

	function ingest(
		rows: PostedRow[],
		options: IngestionOptions = { cleared: false },
	) {
		return db.transaction(
			(tx) => ingestPostedRows(tx, checking, rows, options),
			{ behavior: "immediate" },
		);
	}

	it("lands Bank Sync rows cleared with their external id and Bank Connection, not as a file import", () => {
		db.insert(schema.bankConnection)
			.values({
				id: "connection",
				budgetId: "budget",
				provider: "simplefin",
				displayName: "SimpleFIN",
				encryptedCredentials: "{}",
			})
			.run();

		const [id] = ingest(
			[row({ originalStatement: "COFFEE", externalId: "TRN-1" })],
			{ cleared: true, bankConnectionId: "connection" },
		);

		expect(ledger.getById("budget", id)).toMatchObject({
			cleared: true,
			reviewStatus: "needs_review",
			originalStatement: "COFFEE",
			importId: null,
			externalTransactionId: "TRN-1",
			bankConnectionId: "connection",
		});
	});

	const rowsIn = (accountId: string) =>
		ledger.list("budget", { accountId }).transactions;

	it("runs Transaction Rules, creates the rule-named Payee once, and keeps the Original Statement and external id", () => {
		rules.create(
			"budget",
			{
				name: "Blue Bottle",
				conditions: [
					{
						field: "originalStatement",
						operator: "contains",
						value: "BLUE BOTTLE",
					},
				],
				actions: {
					setPayeeName: "Blue Bottle Coffee",
					classification: { type: "setCategory", categoryId: coffeeId },
				},
			},
			"owner",
		);

		ingest([
			row({
				originalStatement: "SQ *BLUE BOTTLE 0423",
				payeeName: "SQ *BLUE BOTTLE 0423",
				memo: "card 1234",
				externalId: "bank:1",
			}),
			row({
				date: "2026-04-24",
				originalStatement: "SQ *BLUE BOTTLE 0424",
				payeeName: "SQ *BLUE BOTTLE 0424",
				externalId: "bank:2",
			}),
		]);

		const ingested = rowsIn("checking");
		expect(ingested).toHaveLength(2);
		const payeeIds = new Set(ingested.map((t) => t.payeeId));
		expect(payeeIds.size).toBe(1);
		expect(
			db
				.select()
				.from(schema.payee)
				.all()
				.map((p) => p.name),
		).toEqual(["Blue Bottle Coffee"]);
		expect(ingested).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					date: "2026-04-23",
					amount: -575,
					categoryId: coffeeId,
					memo: "card 1234",
					originalStatement: "SQ *BLUE BOTTLE 0423",
					importId: "bank:1",
					cleared: false,
					reviewStatus: "needs_review",
				}),
				expect.objectContaining({
					date: "2026-04-24",
					originalStatement: "SQ *BLUE BOTTLE 0424",
					importId: "bank:2",
				}),
			]),
		);
	});

	it("links a Convert to Transfer row to a counterpart it creates in the target account", () => {
		rules.create(
			"budget",
			{
				name: "To savings",
				conditions: [
					{
						field: "originalStatement",
						operator: "contains",
						value: "ONLINE TRANSFER TO SAV",
					},
				],
				actions: {
					classification: {
						type: "convertToTransfer",
						targetAccountId: "savings",
					},
				},
			},
			"owner",
		);

		const [ingestedId] = ingest([
			row({
				date: "2026-11-03",
				amount: -50_000,
				originalStatement: "ONLINE TRANSFER TO SAV 1234",
				externalId: "bank:t1",
			}),
		]);

		const [counterpart] = rowsIn("savings");
		expect(counterpart).toMatchObject({
			date: "2026-11-03",
			amount: 50_000,
			transferTransactionId: ingestedId,
		});
		expect(ledger.getById("budget", ingestedId)).toMatchObject({
			transferTransactionId: counterpart.id,
			importId: "bank:t1",
		});
	});
});

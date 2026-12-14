import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import {
	budget,
	budgetMember,
	category,
	categoryGroup,
	transaction,
	transactionSplit,
	user,
} from "@/db/schema";
import { AccountService } from "@/lib/services/account-service";
import { ingestPostedRows } from "@/lib/services/posted-row-ingestion";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

const status = (code: number) => expect.objectContaining({ status: code });

describe("Member Attribution", () => {
	let db: ReturnType<typeof createTestDb>;
	let accounts: AccountService;
	let transactions: TransactionService;
	let joint: string;
	let sam: string;

	beforeEach(() => {
		db = createTestDb();
		accounts = new AccountService(db);
		transactions = new TransactionService(db);
		db.insert(user)
			.values(
				["ana", "bo", "outsider"].map((id) => ({
					id,
					name: id,
					email: `${id}@example.com`,
				})),
			)
			.run();
		db.insert(budget).values({ id: "b", name: "B", createdBy: "ana" }).run();
		db.insert(budgetMember)
			.values([
				{ id: "m1", budgetId: "b", userId: "ana", role: "owner" },
				{ id: "m2", budgetId: "b", userId: "bo", role: "viewer" },
			])
			.run();
		db.insert(categoryGroup)
			.values({ id: "g", budgetId: "b", name: "G" })
			.run();
		db.insert(category).values({ id: "c", groupId: "g", name: "Food" }).run();
		joint = accounts.create("b", { name: "Joint", type: "checking" }).id;
		sam = accounts.create("b", {
			name: "Bo's card",
			type: "checking",
			attributedUserId: "bo",
		}).id;
	});

	const attribution = (id: string) =>
		db
			.select({ id: transaction.attributedUserId })
			.from(transaction)
			.where(eq(transaction.id, id))
			.get()?.id;

	it("defaults an account to Shared and lets any member hold its attribution", () => {
		const summaries = accounts.list("b");
		expect(summaries.find((a) => a.id === joint)?.attributedUserId).toBeNull();
		// bo is a Viewer: attribution is not a permission.
		expect(summaries.find((a) => a.id === sam)?.attributedUserId).toBe("bo");
	});

	it("rejects attribution to someone outside the Budget", () => {
		expect(() =>
			accounts.create("b", {
				name: "X",
				type: "checking",
				attributedUserId: "outsider",
			}),
		).toThrow(status(404));
		expect(() =>
			accounts.update("b", joint, { attributedUserId: "outsider" }),
		).toThrow(status(404));
		expect(() =>
			transactions.create("b", {
				accountId: joint,
				date: "2026-01-01",
				amount: -100,
				attributedUserId: "outsider",
			}),
		).toThrow(status(404));
	});

	it("makes a new transaction inherit its account's attribution", () => {
		const inherited = transactions.create("b", {
			accountId: sam,
			date: "2026-01-01",
			amount: -100,
		});
		expect(inherited.attributedUserId).toBe("bo");
		const shared = transactions.create("b", {
			accountId: joint,
			date: "2026-01-01",
			amount: -100,
		});
		expect(shared.attributedUserId).toBeNull();
	});

	it("lets a transaction override the account, including back to Shared", () => {
		const row = transactions.create("b", {
			accountId: sam,
			date: "2026-01-01",
			amount: -100,
			attributedUserId: "ana",
		});
		expect(row.attributedUserId).toBe("ana");
		const shared = transactions.create("b", {
			accountId: sam,
			date: "2026-01-01",
			amount: -100,
			attributedUserId: null,
		});
		expect(shared.attributedUserId).toBeNull();
		const edited = transactions.update("b", row.id, { attributedUserId: null });
		expect(edited.attributedUserId).toBeNull();
	});

	it("keeps a plain field edit from touching attribution", () => {
		const row = transactions.create("b", {
			accountId: sam,
			date: "2026-01-01",
			amount: -100,
		});
		const edited = transactions.update("b", row.id, { memo: "lunch" });
		expect(edited.attributedUserId).toBe("bo");
	});

	it("inherits attribution on each split line, with per-split overrides", () => {
		const row = transactions.create("b", {
			accountId: sam,
			date: "2026-01-01",
			amount: -300,
			splits: [
				{ amount: -100, categoryId: "c" },
				{ amount: -100, categoryId: "c", attributedUserId: "ana" },
				{ amount: -100, categoryId: "c", attributedUserId: null },
			],
		});
		expect(row.attributedUserId).toBe("bo");
		expect(row.splits.map((line) => line.attributedUserId)).toEqual(
			expect.arrayContaining(["bo", "ana", null]),
		);
		expect(row.splits).toHaveLength(3);
	});

	it("keeps a split's override when the parent is re-saved without it", () => {
		const row = transactions.create("b", {
			accountId: joint,
			date: "2026-01-01",
			amount: -200,
			splits: [
				{ amount: -100, categoryId: "c", attributedUserId: "ana" },
				{ amount: -100, categoryId: "c" },
			],
		});
		const resaved = transactions.update("b", row.id, {
			splits: row.splits.map((line) => ({
				id: line.id,
				amount: line.amount,
				categoryId: line.categoryId,
			})),
		});
		expect(resaved.splits.map((l) => l.attributedUserId).sort()).toEqual(
			[null, "ana"].sort(),
		);
	});

	it("moves inherited split lines with the parent but not overridden ones", () => {
		const row = transactions.create("b", {
			accountId: joint,
			date: "2026-01-01",
			amount: -200,
			splits: [
				{ amount: -100, categoryId: "c" },
				{ amount: -100, categoryId: "c", attributedUserId: "bo" },
			],
		});
		const edited = transactions.update("b", row.id, {
			attributedUserId: "ana",
		});
		expect(edited.attributedUserId).toBe("ana");
		expect(edited.splits.map((line) => line.attributedUserId).sort()).toEqual([
			"ana",
			"bo",
		]);
	});

	it("changes an account's attribution prospectively by default", () => {
		const before = transactions.create("b", {
			accountId: joint,
			date: "2026-01-01",
			amount: -100,
		});
		accounts.update("b", joint, { attributedUserId: "ana" });
		expect(attribution(before.id)).toBeNull();
		const after = transactions.create("b", {
			accountId: joint,
			date: "2026-01-02",
			amount: -100,
		});
		expect(after.attributedUserId).toBe("ana");
	});

	it("can retroactively update existing transactions and inherited splits", () => {
		const plain = transactions.create("b", {
			accountId: joint,
			date: "2026-01-01",
			amount: -100,
		});
		const split = transactions.create("b", {
			accountId: joint,
			date: "2026-01-01",
			amount: -200,
			splits: [
				{ amount: -100, categoryId: "c" },
				{ amount: -100, categoryId: "c", attributedUserId: "bo" },
			],
		});
		const other = transactions.create("b", {
			accountId: sam,
			date: "2026-01-01",
			amount: -100,
		});
		accounts.update("b", joint, {
			attributedUserId: "ana",
			applyAttributionToExisting: true,
		});
		expect(attribution(plain.id)).toBe("ana");
		expect(attribution(split.id)).toBe("ana");
		expect(
			db
				.select({ a: transactionSplit.attributedUserId })
				.from(transactionSplit)
				.where(eq(transactionSplit.transactionId, split.id))
				.all()
				.map((row) => row.a)
				.sort(),
		).toEqual(["ana", "bo"]);
		// Another account's rows are never touched.
		expect(attribution(other.id)).toBe("bo");
	});

	it("applies the retroactive flag only when attribution changes in the same request", () => {
		const row = transactions.create("b", {
			accountId: sam,
			date: "2026-01-01",
			amount: -100,
			attributedUserId: "ana",
		});
		accounts.update("b", sam, {
			name: "Renamed",
			applyAttributionToExisting: true,
		});
		expect(attribution(row.id)).toBe("ana");
	});

	it("inherits each side of a transfer from its own account", () => {
		const row = transactions.create("b", {
			accountId: sam,
			date: "2026-01-01",
			amount: -500,
			transferAccountId: joint,
		});
		expect(row.attributedUserId).toBe("bo");
		const counterpart = db
			.select()
			.from(transaction)
			.where(eq(transaction.id, row.transferTransactionId ?? ""))
			.get();
		expect(counterpart?.attributedUserId).toBeNull();
	});

	it("preserves transaction and split attribution when duplicating entries and updates split-only attribution edits", () => {
		const split = transactions.create("b", {
			accountId: sam,
			date: "2026-01-01",
			amount: -200,
			splits: [
				{ amount: -100, categoryId: "c" },
				{ amount: -100, categoryId: "c", attributedUserId: "ana" },
			],
		});
		// Editing only a split line's attribution persists instead of treating splits as unchanged.
		const reattributed = transactions.update("b", split.id, {
			splits: [
				{
					id: split.splits[0].id,
					amount: -100,
					categoryId: "c",
					attributedUserId: null,
				},
				{
					id: split.splits[1].id,
					amount: -100,
					categoryId: "c",
					attributedUserId: "ana",
				},
			],
		});
		expect(
			reattributed.splits.map((line) => line.attributedUserId).sort(),
		).toEqual([null, "ana"].sort());

		transactions.bulkAction("b", {
			action: "duplicate",
			transactionIds: [split.id],
		});
		const all = transactions.list("b", { accountId: sam }).transactions;
		const copy = all.find((entry) => entry.id !== split.id);
		expect(copy?.attributedUserId).toBe("bo");
		expect(copy?.splits.map((line) => line.attributedUserId).sort()).toEqual(
			[null, "ana"].sort(),
		);
	});

	it("inherits the destination account's Member Attribution on newly created split and rule transfer counterparts", () => {
		const anaAccount = accounts.create("b", {
			name: "Ana Savings",
			type: "savings",
			attributedUserId: "ana",
		}).id;

		// Split transfer counterpart inherits anaAccount's attribution ("ana").
		const splitParent = transactions.create("b", {
			accountId: joint,
			date: "2026-01-03",
			amount: -1000,
			splits: [
				{ amount: -600, categoryId: "c" },
				{ amount: -400, transferAccountId: anaAccount },
			],
		});
		const splitCounterpartId =
			splitParent.splits.find((s) => s.transferTransactionId)
				?.transferTransactionId ?? "";
		expect(attribution(splitCounterpartId)).toBe("ana");

		// Convert to Transfer rule counterpart inherits sam's attribution ("bo").
		new TransactionRuleService(db).create(
			"b",
			{
				name: "Transfer to Sam",
				conditions: [
					{
						field: "originalStatement",
						operator: "contains",
						value: "XFER SAM",
					},
				],
				actions: {
					classification: {
						type: "convertToTransfer",
						targetAccountId: sam,
					},
				},
			},
			"owner",
		);
		const [importedId] = db.transaction((tx) =>
			ingestPostedRows(
				tx,
				{ id: joint, budgetId: "b" },
				[
					{
						date: "2026-01-04",
						amount: -750,
						originalStatement: "XFER SAM",
						payeeName: null,
						memo: null,
						externalId: "ext-xfer-1",
					},
				],
				{ cleared: false },
			),
		);
		const imported = transactions.getById("b", importedId);
		expect(imported.attributedUserId).toBeNull();
		expect(attribution(imported.transferTransactionId ?? "")).toBe("bo");
	});

	it("inherits the account's Member Attribution on opening and reconciliation adjustment system entries", () => {
		const attributedWithOpening = accounts.create("b", {
			name: "Bo Savings",
			type: "savings",
			attributedUserId: "bo",
			openingBalance: 25_000,
			openingDate: "2026-01-01",
		});
		const openingRows = transactions.list("b", {
			accountId: attributedWithOpening.id,
		}).transactions;
		expect(openingRows).toHaveLength(1);
		expect(openingRows[0]).toMatchObject({
			entryKind: "opening",
			attributedUserId: "bo",
		});

		const reconciled = accounts.reconcile("b", {
			accountId: attributedWithOpening.id,
			date: "2026-01-15",
			statementBalance: 30_000,
			createAdjustment: true,
		});
		expect(reconciled.adjustmentTransactionId).not.toBeNull();
		expect(attribution(reconciled.adjustmentTransactionId ?? "")).toBe("bo");

		// Shared accounts still post Shared (`null`) opening and adjustment entries.
		const sharedWithOpening = accounts.create("b", {
			name: "Shared Savings",
			type: "savings",
			openingBalance: 10_000,
			openingDate: "2026-01-01",
		});
		const sharedReconciled = accounts.reconcile("b", {
			accountId: sharedWithOpening.id,
			date: "2026-01-15",
			statementBalance: 12_000,
			createAdjustment: true,
		});
		expect(
			transactions.list("b", { accountId: sharedWithOpening.id })
				.transactions[0]?.attributedUserId,
		).toBeNull();
		expect(
			attribution(sharedReconciled.adjustmentTransactionId ?? ""),
		).toBeNull();
	});
});

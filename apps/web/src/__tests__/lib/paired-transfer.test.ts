import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import {
	linkLegs,
	removeCounterparts,
	type SavedLeg,
	saveCounterpart,
	unlinkLegs,
} from "@/lib/services/paired-transfer";
import { createTestDb } from "../test-utils";

const LONG_AGO = new Date("2025-01-01T00:00:00Z");
const conflict = expect.objectContaining({
	name: "ReconciledTransactionError",
	status: 409,
});

describe("paired-transfer", () => {
	let db: ReturnType<typeof createTestDb>;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(schema.budget)
			.values({ id: "budget", name: "Household", createdBy: "owner" })
			.run();
		db.insert(schema.categoryGroup)
			.values({ id: "group", budgetId: "budget", name: "Bills" })
			.run();
		for (const id of ["bills", "debt"]) {
			db.insert(schema.category)
				.values({ id, groupId: "group", name: id })
				.run();
		}
		for (const [id, onBudget] of [
			["checking", true],
			["visa", true],
			["reserve", true],
			["loan", false],
		] as const) {
			db.insert(schema.financialAccount)
				.values({
					id,
					budgetId: "budget",
					name: id,
					type: "checking",
					onBudget,
				})
				.run();
		}
	});

	function addRow(
		values: Partial<typeof schema.transaction.$inferInsert> & { id: string },
	) {
		db.insert(schema.transaction)
			.values({
				accountId: "checking",
				date: "2025-12-02",
				amount: -500,
				updatedAt: LONG_AGO,
				...values,
			})
			.run();
	}

	function row(id: string) {
		const found = db
			.select()
			.from(schema.transaction)
			.where(eq(schema.transaction.id, id))
			.get();
		if (!found) throw new Error(`No transaction ${id}`);
		return found;
	}

	/** Checking -500 on Dec 2 linked to Visa +500 on `visaDate`. */
	function addPair(
		visaDate: string,
		visa: Partial<typeof schema.transaction.$inferInsert> = {},
	) {
		addRow({ id: "out", transferTransactionId: "in" });
		addRow({
			id: "in",
			accountId: "visa",
			date: visaDate,
			amount: 500,
			transferTransactionId: "out",
			...visa,
		});
	}

	/** Saves the counterpart of the Checking leg after `edit`. */
	function save(
		edit: Partial<SavedLeg> = {},
		{
			destinationId = "visa",
			categoryId = null as string | null,
			allowReconciled = false,
		} = {},
	) {
		return saveCounterpart(db, {
			leg: {
				id: "out",
				accountId: "checking",
				date: "2025-12-02",
				amount: -500,
				previous: { accountId: "checking", date: "2025-12-02" },
				...edit,
			},
			counterpart: row("in"),
			destination: { id: destinationId },
			categoryId,
			newLeg: {},
			allowReconciled,
		});
	}

	describe("saveCounterpart", () => {
		it("creates the missing leg with the opposite amount and the saved leg's date", () => {
			addRow({ id: "out" });

			const id = saveCounterpart(db, {
				leg: {
					id: "out",
					accountId: "checking",
					date: "2025-12-02",
					amount: -500,
				},
				counterpart: undefined,
				destination: { id: "visa", attributedUserId: "owner" },
				categoryId: null,
				newLeg: { memo: "Card", cleared: true, isHidden: true },
				allowReconciled: false,
			});

			expect(row(id)).toMatchObject({
				accountId: "visa",
				date: "2025-12-02",
				amount: 500,
				transferTransactionId: "out",
				attributedUserId: "owner",
				memo: "Card",
				cleared: true,
				isHidden: true,
				reconciled: false,
			});
		});

		it.each([
			["keeps a shared date", "2025-12-02", "2025-12-02", "2025-12-02"],
			["moves a shared date", "2025-12-02", "2025-12-03", "2025-12-03"],
			["keeps its own date", "2025-12-06", "2025-12-02", "2025-12-06"],
			[
				"keeps its own date when the other changes",
				"2025-12-06",
				"2025-12-03",
				"2025-12-06",
			],
		])("%s", (_name, counterpartDate, savedDate, expected) => {
			addPair(counterpartDate);

			// The amount change forces a write, so the date is decided every time.
			save({ date: savedDate, amount: -600 });

			expect(row("in")).toMatchObject({ date: expected, amount: 600 });
		});

		it("does not write a counterpart that stays the same", () => {
			addPair("2025-12-06");

			expect(save({ date: "2025-12-03" })).toBe("in");

			expect(row("in").updatedAt).toEqual(LONG_AGO);
		});

		it.each<[string, Partial<SavedLeg>, string]>([
			["its account", {}, "reserve"],
			["its amount", { amount: -600 }, "visa"],
			["its date", { date: "2025-12-03" }, "visa"],
			["the saved leg's account", { accountId: "reserve" }, "visa"],
		])(
			"refuses to change %s when reconciled, unless overridden",
			(_name, edit, destinationId) => {
				addPair("2025-12-02", { reconciled: true });
				const before = row("in");

				expect(() => save(edit, { destinationId })).toThrow(conflict);
				expect(row("in")).toEqual(before);

				save(edit, { destinationId, allowReconciled: true });
				expect(row("in")).toMatchObject({
					accountId: destinationId,
					amount: -(edit.amount ?? -500),
					date: edit.date ?? "2025-12-02",
					// Only a move to another account ends reconciliation.
					reconciled: destinationId === "visa",
				});
			},
		);

		it("lets a reconciled counterpart change Category or keep its own date", () => {
			addPair("2025-12-06", { reconciled: true });

			save({ date: "2025-12-03" }, { categoryId: "bills" });

			expect(row("in")).toMatchObject({
				date: "2025-12-06",
				categoryId: "bills",
				reconciled: true,
			});
		});
	});

	describe("linkLegs", () => {
		it.each([
			["neither side of a same-side transfer", "visa", null],
			["the Budget Account side of a cross-boundary one", "loan", "bills"],
		])("keeps the Category on %s", (_name, otherAccountId, expected) => {
			addRow({ id: "out", categoryId: "bills" });
			addRow({
				id: "in",
				accountId: otherAccountId,
				date: "2025-12-06",
				amount: 500,
				categoryId: "debt",
			});

			linkLegs(db, ["in", "out"]);

			expect(row("out")).toMatchObject({
				transferTransactionId: "in",
				date: "2025-12-02",
				categoryId: expected,
				matchState: "none",
				transferPairSnapshot: null,
			});
			expect(row("in")).toMatchObject({
				transferTransactionId: "out",
				date: "2025-12-06",
				categoryId: null,
			});
		});
	});

	describe("removeCounterparts", () => {
		beforeEach(() => {
			db.insert(schema.bankConnection)
				.values({
					id: "bank",
					budgetId: "budget",
					provider: "simplefin",
					displayName: "Bank",
					encryptedCredentials: "sealed",
				})
				.run();
		});

		const synced = {
			bankConnectionId: "bank",
			externalTransactionId: "VISA-PAY",
		};

		it("tombstones a synced leg and resets an auto-paired survivor", () => {
			addRow({ id: "out" });
			addRow({ id: "in", accountId: "visa", amount: 500, ...synced });
			linkLegs(db, ["out", "in"], { autoPaired: true });

			removeCounterparts(db, "out", [row("in")], { allowReconciled: false });

			expect(db.select().from(schema.syncedTransactionTombstone).all()).toEqual(
				[
					expect.objectContaining({
						accountId: "visa",
						provider: "simplefin",
						externalTransactionId: "VISA-PAY",
					}),
				],
			);
			expect(db.select().from(schema.transaction).all()).toEqual([
				expect.objectContaining({
					id: "out",
					transferTransactionId: null,
					matchState: "none",
					transferPairSnapshot: null,
					transferPairUnlinked: true,
				}),
			]);
		});

		it("leaves a matched survivor's pairing state alone", () => {
			addPair("2025-12-02");
			db.update(schema.transaction)
				.set({ matchState: "matched", transferTransactionId: null })
				.where(eq(schema.transaction.id, "out"))
				.run();

			removeCounterparts(db, "out", [row("in")], { allowReconciled: false });

			expect(row("out")).toMatchObject({
				matchState: "matched",
				transferPairUnlinked: false,
			});
		});

		it("refuses to remove a reconciled leg unless overridden", () => {
			addPair("2025-12-02", { reconciled: true });
			const legs = [row("in")];

			expect(() =>
				removeCounterparts(db, "out", legs, { allowReconciled: false }),
			).toThrow(conflict);
			expect(row("in")).toEqual(legs[0]);

			removeCounterparts(db, "out", legs, { allowReconciled: true });
			expect(() => row("in")).toThrow("No transaction in");
		});
	});

	describe("unlinkLegs", () => {
		function autoPair() {
			addRow({ id: "out", categoryId: "bills" });
			addRow({
				id: "in",
				accountId: "visa",
				date: "2025-12-06",
				amount: 500,
				categoryId: "debt",
			});
			linkLegs(db, ["out", "in"], { autoPaired: true });
		}
		const legs = () =>
			[row("out"), row("in")].map((leg) => ({
				id: leg.id,
				reconciled: leg.reconciled,
				snapshot: leg.transferPairSnapshot,
			}));

		it("restores each leg's Category unless it was deleted since", () => {
			autoPair();
			expect(row("out")).toMatchObject({
				categoryId: null,
				matchState: "transfer_auto_paired",
			});
			db.delete(schema.category).where(eq(schema.category.id, "debt")).run();

			unlinkLegs(db, legs());

			const unlinked = {
				transferTransactionId: null,
				matchState: "none",
				transferPairSnapshot: null,
				transferPairUnlinked: true,
			};
			expect(row("out")).toMatchObject({
				...unlinked,
				date: "2025-12-02",
				categoryId: "bills",
			});
			expect(row("in")).toMatchObject({
				...unlinked,
				date: "2025-12-06",
				categoryId: null,
			});
		});

		it("refuses when either leg is reconciled", () => {
			autoPair();
			db.update(schema.transaction)
				.set({ reconciled: true })
				.where(eq(schema.transaction.id, "in"))
				.run();

			expect(() => unlinkLegs(db, legs())).toThrow(conflict);
			expect(row("out").transferTransactionId).toBe("in");
		});
	});
});

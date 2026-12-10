import { describe, expect, it } from "vitest";
import type { BudgetMode } from "@/lib/contracts/common";
import { validateNormalizedImport } from "@/lib/migration/validate";
import {
	makeAccount,
	makeAssignment,
	makeCategory,
	makeCategoryGroup,
	makeNormalizedImport,
	makePayee,
	makeSplit,
	makeTag,
	makeTransaction,
} from "./normalized-import-builder";

/**
 * `validateNormalizedImport` called directly on a hand-built IR. The older
 * check families (settings, refs, Category Group kind, transfers, splits,
 * unique indexes, dates, tombstones) and the Assigned and Planned mode gates
 * have failing rows here; a new rule adds rows in the same style. Planned
 * rows, Move/Reset Rollovers, Targets, Target Snoozes, Scheduled Transactions
 * and Account Balance Snapshots are still covered only end to end in
 * `migration-import*.test.ts`, as are adapter mapping and the commit.
 */

const MODES: BudgetMode[] = ["zero_based", "forecast"];

/** `count` transactions t0, t1, … that each fail the date check. */
const transactionsWithBadDates = (count: number) =>
	Array.from({ length: count }, (_, i) =>
		makeTransaction({ ref: `t${i}`, date: "not-a-date" }),
	);

describe("validateNormalizedImport", () => {
	describe("baseline", () => {
		it.each(MODES)("accepts the minimal IR in %s mode", (mode) => {
			expect(validateNormalizedImport(makeNormalizedImport({ mode }))).toEqual(
				[],
			);
		});

		it("applies shallow overrides of the Budget and of top-level sections", () => {
			const data = makeNormalizedImport({
				mode: "forecast",
				budget: { currency: "EUR" },
				tags: [makeTag()],
			});
			expect(data.budget).toMatchObject({ mode: "forecast", currency: "EUR" });
			expect(data.tags).toHaveLength(1);
			expect(validateNormalizedImport(data)).toEqual([]);
		});
	});

	describe("Budget settings", () => {
		it("rejects an unsupported currency", () => {
			const data = makeNormalizedImport({ budget: { currency: "XXX" } });
			expect(validateNormalizedImport(data)).toEqual([
				"The currency XXX isn't supported.",
			]);
		});

		it("rejects an invalid timezone", () => {
			const data = makeNormalizedImport({
				budget: { timezone: "Mars/Olympus_Mons" },
			});
			expect(validateNormalizedImport(data)).toEqual([
				"The timezone Mars/Olympus_Mons isn't valid.",
			]);
		});
	});

	describe("refs", () => {
		it("rejects two accounts that share a ref", () => {
			const data = makeNormalizedImport({
				accounts: [makeAccount(), makeAccount({ name: "Savings" })],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"Two accounts share the id account-1.",
			]);
		});

		it("rejects two split lines that share a ref, even across transactions", () => {
			const data = makeNormalizedImport({
				transactions: [
					makeTransaction({
						ref: "t1",
						amount: -100,
						splits: [makeSplit({ ref: "s1", amount: -100 })],
					}),
					makeTransaction({
						ref: "t2",
						amount: -200,
						splits: [makeSplit({ ref: "s1", amount: -200 })],
					}),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"Two split lines share the id s1.",
			]);
		});

		it("rejects a Category that points at a missing Category Group", () => {
			const data = makeNormalizedImport({
				categories: [makeCategory({ groupRef: "missing" })],
			});
			expect(validateNormalizedImport(data)).toEqual([
				'Category "Rent" refers to a missing Category Group (missing).',
			]);
		});

		it("rejects a transaction that points at a missing account", () => {
			const data = makeNormalizedImport({
				transactions: [makeTransaction({ accountRef: "missing" })],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"Transaction transaction-1 refers to a missing account (missing).",
			]);
		});

		it("rejects a split line that points at a missing Tag", () => {
			const data = makeNormalizedImport({
				transactions: [
					makeTransaction({
						amount: -100,
						splits: [makeSplit({ amount: -100, tagRefs: ["missing"] })],
					}),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"Split line split-1 refers to a missing Tag (missing).",
			]);
		});

		it("rejects a Payee whose auto-Category is missing", () => {
			const data = makeNormalizedImport({
				payees: [makePayee({ autoCategoryRef: "missing" })],
			});
			expect(validateNormalizedImport(data)).toEqual([
				'Payee "Landlord" refers to a missing Category (missing).',
			]);
		});
	});

	describe("Category Group kind against the Budget Mode", () => {
		it("refuses an income Category Group in Zero-Based Mode", () => {
			const data = makeNormalizedImport({
				mode: "zero_based",
				categoryGroups: [makeCategoryGroup({ name: "Pay", kind: "income" })],
			});
			expect(validateNormalizedImport(data)).toEqual([
				'Category Group "Pay": Income category groups are not allowed in Zero-Based Mode',
			]);
		});

		it("refuses a Credit Card Payment Category Group in Forecast Mode", () => {
			const data = makeNormalizedImport({
				mode: "forecast",
				categoryGroups: [
					makeCategoryGroup({ name: "Cards", kind: "cc_payment" }),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([
				'Category Group "Cards": Credit Card Payment category groups are not allowed in Forecast Mode',
			]);
		});

		it.each([
			["an income Category Group in Forecast Mode", "forecast", "income"],
			[
				"a Credit Card Payment Category Group in Zero-Based Mode",
				"zero_based",
				"cc_payment",
			],
		] as const)("accepts %s", (_label, mode, kind) => {
			const data = makeNormalizedImport({
				mode,
				categoryGroups: [makeCategoryGroup({ kind })],
			});
			expect(validateNormalizedImport(data)).toEqual([]);
		});
	});

	describe("Credit Card Payment Categories", () => {
		it("rejects two Categories linked to one card", () => {
			const data = makeNormalizedImport({
				accounts: [
					makeAccount(),
					makeAccount({ ref: "card-1", name: "Visa", type: "credit_card" }),
				],
				categories: [
					makeCategory({ ref: "c1", linkedAccountRef: "card-1" }),
					makeCategory({
						ref: "c2",
						name: "Visa 2",
						linkedAccountRef: "card-1",
					}),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"Two Categories pay the same credit card (card-1).",
			]);
		});
	});

	describe("Tags", () => {
		it("rejects two Tags with one name", () => {
			const data = makeNormalizedImport({
				tags: [makeTag({ ref: "tag-1" }), makeTag({ ref: "tag-2" })],
			});
			expect(validateNormalizedImport(data)).toEqual([
				'Two Tags are named "Holiday".',
			]);
		});
	});

	describe("transfers", () => {
		it("rejects a transfer whose counterpart doesn't point back", () => {
			const data = makeNormalizedImport({
				transactions: [
					makeTransaction({ ref: "out", transferRef: "in" }),
					makeTransaction({ ref: "in", amount: 1000, transferRef: null }),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"Transaction out's transfer counterpart doesn't point back at it.",
			]);
		});

		it("rejects a transfer to a missing transaction", () => {
			const data = makeNormalizedImport({
				transactions: [makeTransaction({ ref: "out", transferRef: "gone" })],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"Transaction out refers to a missing transaction (gone).",
			]);
		});

		it("accepts a transfer pair that points at each other", () => {
			const data = makeNormalizedImport({
				transactions: [
					makeTransaction({ ref: "out", transferRef: "in" }),
					makeTransaction({ ref: "in", amount: 1000, transferRef: "out" }),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([]);
		});

		it("rejects a split transfer line whose counterpart doesn't point back", () => {
			const data = makeNormalizedImport({
				transactions: [
					makeTransaction({
						ref: "parent",
						amount: -1000,
						splits: [makeSplit({ amount: -1000, transferRef: "other" })],
					}),
					makeTransaction({ ref: "other", amount: 1000, transferRef: null }),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"Split line split-1's transfer counterpart doesn't point back at it.",
			]);
		});
	});

	describe("splits", () => {
		it("rejects split lines that don't add up to the amount", () => {
			const data = makeNormalizedImport({
				transactions: [
					makeTransaction({
						amount: -1000,
						splits: [
							makeSplit({ ref: "s1", amount: -600 }),
							makeSplit({ ref: "s2", amount: -300 }),
						],
					}),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"Transaction transaction-1's split lines don't add up to its amount.",
			]);
		});

		it("accepts split lines that add up", () => {
			const data = makeNormalizedImport({
				transactions: [
					makeTransaction({
						amount: -1000,
						splits: [
							makeSplit({ ref: "s1", amount: -600 }),
							makeSplit({ ref: "s2", amount: -400 }),
						],
					}),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([]);
		});
	});

	describe("unique indexes", () => {
		it("rejects a duplicate importId in one account", () => {
			const data = makeNormalizedImport({
				transactions: [
					makeTransaction({ ref: "t1", importId: "abc" }),
					makeTransaction({ ref: "t2", importId: "abc" }),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"Two transactions in one account share the importId abc.",
			]);
		});

		it("rejects a duplicate externalTransactionId in one account", () => {
			const data = makeNormalizedImport({
				transactions: [
					makeTransaction({ ref: "t1", externalTransactionId: "ext-1" }),
					makeTransaction({ ref: "t2", externalTransactionId: "ext-1" }),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"Two transactions in one account share the externalTransactionId ext-1.",
			]);
		});

		it("accepts the same importId in different accounts", () => {
			const data = makeNormalizedImport({
				accounts: [makeAccount(), makeAccount({ ref: "account-2" })],
				transactions: [
					makeTransaction({ ref: "t1", importId: "abc" }),
					makeTransaction({
						ref: "t2",
						accountRef: "account-2",
						importId: "abc",
					}),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([]);
		});
	});

	describe("transaction dates", () => {
		it("rejects an invalid transaction date", () => {
			const data = makeNormalizedImport({
				transactions: [makeTransaction({ date: "2025-02-30" })],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"Transaction transaction-1 has an invalid date 2025-02-30.",
			]);
		});
	});

	describe("Assigned", () => {
		it("rejects an invalid Assigned month", () => {
			const data = makeNormalizedImport({
				assignments: [makeAssignment({ month: "2025-13" })],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"Assigned has an invalid month 2025-13.",
			]);
		});

		it("rejects two Assigned values for one Category and month", () => {
			const data = makeNormalizedImport({
				assignments: [makeAssignment(), makeAssignment({ assigned: 200 })],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"A Category has two Assigned values for 2025-01.",
			]);
		});

		it("rejects Assigned for a missing Category", () => {
			const data = makeNormalizedImport({
				assignments: [makeAssignment({ categoryRef: "missing" })],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"Assigned for 2025-01 refers to a missing Category (missing).",
			]);
		});
	});

	describe("synced-transaction tombstones", () => {
		const tombstone = {
			accountRef: "account-1",
			provider: "simplefin",
			externalTransactionId: "ext-1",
		} as const;

		it("rejects a duplicate tombstone", () => {
			const data = makeNormalizedImport({
				syncedTransactionTombstones: [tombstone, tombstone],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"A synced-transaction tombstone appears twice.",
			]);
		});

		it("accepts the same provider id on another provider", () => {
			const data = makeNormalizedImport({
				syncedTransactionTombstones: [
					tombstone,
					{ ...tombstone, provider: "teller" },
				],
			});
			expect(validateNormalizedImport(data)).toEqual([]);
		});

		it("rejects a tombstone for a missing account", () => {
			const data = makeNormalizedImport({
				syncedTransactionTombstones: [{ ...tombstone, accountRef: "missing" }],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"A synced-transaction tombstone refers to a missing account (missing).",
			]);
		});
	});

	describe("sections only one Budget Mode uses", () => {
		it("rejects Assigned amounts in a Forecast Mode Budget", () => {
			const data = makeNormalizedImport({
				mode: "forecast",
				assignments: [makeAssignment()],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"This Forecast Mode Budget has Assigned amounts, which only Zero-Based Mode uses.",
			]);
		});

		it("rejects Planned amounts in a Zero-Based Mode Budget", () => {
			const data = makeNormalizedImport({
				mode: "zero_based",
				plannedEntries: [
					{
						target: { kind: "category", categoryRef: "category-1" },
						entryKind: "month",
						month: "2025-01",
						amount: 100,
					},
				],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"This Zero-Based Mode Budget has Planned amounts, which only Forecast Mode uses.",
			]);
		});
	});

	describe("error cap", () => {
		it("reports the first 20 problems and counts the rest", () => {
			const data = makeNormalizedImport({
				transactions: transactionsWithBadDates(25),
			});
			const errors = validateNormalizedImport(data);
			expect(errors).toHaveLength(21);
			expect(errors[0]).toBe("Transaction t0 has an invalid date not-a-date.");
			expect(errors[19]).toBe(
				"Transaction t19 has an invalid date not-a-date.",
			);
			expect(errors[20]).toBe("…and 5 more problems.");
		});

		it("doesn't add the summary line at exactly 20 problems", () => {
			const data = makeNormalizedImport({
				transactions: transactionsWithBadDates(20),
			});
			const errors = validateNormalizedImport(data);
			expect(errors).toHaveLength(20);
			expect(errors.at(-1)).toBe(
				"Transaction t19 has an invalid date not-a-date.",
			);
		});
	});
});

import { describe, expect, it } from "vitest";
import {
	ACCOUNT_INVESTMENT_SETTINGS_REFUSAL_MESSAGE,
	type BudgetMode,
	CASH_SETTLEMENT_BALANCE_INVALID_MESSAGE,
	INVESTMENT_ACCOUNT_TYPES,
	LOAN_ACCOUNT_TYPES,
	TRACKING_ACCOUNT_TYPES,
} from "@/lib/contracts/common";
import { FOCUSED_VIEW_NAME_MAX_LENGTH } from "@/lib/contracts/focused-views";
import type {
	NormalizedAccount,
	NormalizedInvestmentTransaction,
} from "@/lib/migration/normalized-import";
import { validateNormalizedImport } from "@/lib/migration/validate";
import {
	makeAccount,
	makeAssignment,
	makeBalanceSnapshot,
	makeCategory,
	makeCategoryGroup,
	makeFocusedView,
	makeImportMapping,
	makeInvestmentHolding,
	makeInvestmentTransaction,
	makeNormalizedImport,
	makePayee,
	makePlannedEntry,
	makeRollover,
	makeRolloverMove,
	makeRolloverReset,
	makeScheduledSplit,
	makeScheduledTransaction,
	makeScheduleOccurrence,
	makeSplit,
	makeTag,
	makeTarget,
	makeTargetSnooze,
	makeTransaction,
	makeTransactionRule,
	type NormalizedImportOverrides,
} from "./normalized-import-builder";

/**
 * `validateNormalizedImport` called directly on a hand-built IR. Failing rows
 * here cover settings, refs, Category Group kind, transfers, splits, unique
 * indexes, dates, tombstones, Scheduled Transactions, Account Balance
 * Snapshots, Investment Transactions, Assigned, Planned, Move/Reset Rollovers, Targets, Target Snoozes,
 * Transaction Rules, Focused Views and import mappings, with the Budget Mode
 * gates, the Budget Mode metadata refusals (scope, Flex Bucket, Rollover and
 * linked Account modes) and the Category-kind rules for Planned (Credit Card
 * Payment Category) and Move/Reset Rollovers (expense Category). A new rule
 * adds rows in the same style.
 *
 * Adapter mapping and the commit are covered end to end in
 * `migration-import*.test.ts`.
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

	describe("Reference Monthly Income value", () => {
		// The OpenBudget JSON adapter already rejects non-integers at parse time;
		// validation is source-independent, so it checks the value itself.
		it.each([-5000, -1, 2 ** 53, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
			"rejects %s",
			(referenceMonthlyIncome) => {
				const data = makeNormalizedImport({
					budget: { referenceMonthlyIncome },
				});
				expect(validateNormalizedImport(data)).toEqual([
					"The Budget: Reference Monthly Income must be a nonnegative integer amount",
				]);
			},
		);

		it.each([null, 0, 500_000, Number.MAX_SAFE_INTEGER])("accepts %s", (v) => {
			const data = makeNormalizedImport({
				budget: { referenceMonthlyIncome: v },
			});
			expect(validateNormalizedImport(data)).toEqual([]);
		});

		it("reports it apart from the Budget Mode gate", () => {
			const data = makeNormalizedImport({
				mode: "forecast",
				budget: { referenceMonthlyIncome: -5000 },
			});
			expect(validateNormalizedImport(data)).toEqual([
				"The Budget: Reference Monthly Income is only available in Zero-Based Mode",
				"The Budget: Reference Monthly Income must be a nonnegative integer amount",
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

	describe("Budget Mode metadata", () => {
		const SCOPE =
			"Group-Level Budgeting (By Group) is only allowed in Forecast Mode";
		const BUCKET = "Flex Buckets are only allowed in Forecast Mode";
		const ROLLOVER = "Opt-in Rollover is only allowed in Forecast Mode";
		const LINKED =
			"Linked Credit Card Payment categories are not allowed in Forecast Mode";
		const optedIn = makeRollover({
			rolloverEnabled: true,
			rolloverConfigured: true,
			rolloverStartMonth: "2025-01",
		});

		it.each([
			["By Group scope", { budgetingScope: "by_group" }, SCOPE],
			["a non-default Flex Bucket", { flexBucket: "fixed" }, BUCKET],
			["an opt-in Rollover", { rollover: optedIn }, ROLLOVER],
		] as const)(
			"refuses %s on a Category Group in Zero-Based Mode",
			(_label, group, refusal) => {
				const data = makeNormalizedImport({
					mode: "zero_based",
					categoryGroups: [makeCategoryGroup(group)],
				});
				expect(validateNormalizedImport(data)).toEqual([
					`Category Group "Bills": ${refusal}`,
				]);
			},
		);

		it("reports every refusal one Category Group carries, in order", () => {
			const data = makeNormalizedImport({
				mode: "zero_based",
				categoryGroups: [
					makeCategoryGroup({
						budgetingScope: "by_group",
						flexBucket: "non_monthly",
						rollover: optedIn,
					}),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([
				`Category Group "Bills": ${SCOPE}`,
				`Category Group "Bills": ${BUCKET}`,
				`Category Group "Bills": ${ROLLOVER}`,
			]);
		});

		it.each([
			["a non-default Flex Bucket", { flexBucket: "non_monthly" }, BUCKET],
			["an opt-in Rollover", { rollover: optedIn }, ROLLOVER],
		] as const)(
			"refuses %s on a Category in Zero-Based Mode",
			(_label, category, refusal) => {
				const data = makeNormalizedImport({
					mode: "zero_based",
					categories: [makeCategory(category)],
				});
				expect(validateNormalizedImport(data)).toEqual([
					`Category "Rent": ${refusal}`,
				]);
			},
		);

		it("refuses an opt-in Rollover on the Flex Budget in Zero-Based Mode", () => {
			const data = makeNormalizedImport({
				mode: "zero_based",
				budget: { flexBudgetRollover: optedIn },
			});
			expect(validateNormalizedImport(data)).toEqual([
				`The Flex Budget: ${ROLLOVER}`,
			]);
		});

		it("refuses a Category linked to an account in Forecast Mode", () => {
			const data = makeNormalizedImport({
				mode: "forecast",
				accounts: [
					makeAccount(),
					makeAccount({ ref: "card-1", name: "Visa", type: "credit_card" }),
				],
				categories: [makeCategory({ linkedAccountRef: "card-1" })],
			});
			expect(validateNormalizedImport(data)).toEqual([
				`Category "Rent": ${LINKED}`,
			]);
		});

		it("accepts the metadata in Forecast Mode that Zero-Based Mode refuses", () => {
			const data = makeNormalizedImport({
				mode: "forecast",
				budget: { flexBudgetRollover: optedIn },
				categoryGroups: [
					makeCategoryGroup({
						budgetingScope: "by_group",
						flexBucket: "fixed",
						rollover: optedIn,
					}),
				],
				categories: [
					makeCategory({ flexBucket: "non_monthly", rollover: optedIn }),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([]);
		});

		it("accepts a Category linked to an account in Zero-Based Mode", () => {
			const data = makeNormalizedImport({
				mode: "zero_based",
				accounts: [
					makeAccount(),
					makeAccount({ ref: "card-1", name: "Visa", type: "credit_card" }),
				],
				categories: [makeCategory({ linkedAccountRef: "card-1" })],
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

	describe("Scheduled Transactions", () => {
		const OWNER = "Scheduled Transaction schedule-1";
		const withSchedule = (
			schedule: Parameters<typeof makeScheduledTransaction>[0],
			extra: NormalizedImportOverrides = {},
		) =>
			makeNormalizedImport({
				scheduledTransactions: [makeScheduledTransaction(schedule)],
				...extra,
			});

		it.each(MODES)(
			"accepts a schedule built from the defaults in %s mode",
			(mode) => {
				expect(validateNormalizedImport(withSchedule({}, { mode }))).toEqual(
					[],
				);
			},
		);

		it("accepts a split schedule, a transfer schedule and a linked occurrence", () => {
			const data = makeNormalizedImport({
				accounts: [makeAccount(), makeAccount({ ref: "account-2" })],
				transactions: [makeTransaction()],
				scheduledTransactions: [
					makeScheduledTransaction({
						ref: "split",
						categoryRef: null,
						splits: [
							makeScheduledSplit({ ref: "s1", amount: -600 }),
							makeScheduledSplit({ ref: "s2", amount: -400 }),
						],
						occurrences: [
							makeScheduleOccurrence({
								status: "linked",
								linkedTransactionRef: "transaction-1",
							}),
						],
					}),
					makeScheduledTransaction({
						ref: "transfer",
						transferAccountRef: "account-2",
						categoryRef: null,
					}),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([]);
		});

		describe("dates", () => {
			it("rejects an invalid next date", () => {
				expect(
					validateNormalizedImport(withSchedule({ nextDate: "2025-02-30" })),
				).toEqual([`${OWNER} has an invalid next date 2025-02-30.`]);
			});

			it("rejects an invalid end date", () => {
				expect(
					validateNormalizedImport(withSchedule({ endDate: "2025-13-01" })),
				).toEqual([`${OWNER} has an invalid end date 2025-13-01.`]);
			});

			it("rejects an end date before the next date", () => {
				expect(
					validateNormalizedImport(
						withSchedule({ nextDate: "2025-02-01", endDate: "2025-01-31" }),
					),
				).toEqual([
					`${OWNER}: End date must be on or after the next occurrence.`,
				]);
			});

			it("rejects a custom_days schedule without interval days", () => {
				expect(
					validateNormalizedImport(
						withSchedule({ frequency: "custom_days", intervalDays: null }),
					),
				).toEqual([`${OWNER}: Custom schedules require interval days.`]);
			});

			it("accepts a custom_days schedule with interval days", () => {
				expect(
					validateNormalizedImport(
						withSchedule({ frequency: "custom_days", intervalDays: 10 }),
					),
				).toEqual([]);
			});

			it.each([0, 32])("rejects the anchor day %i", (anchorDay) => {
				expect(validateNormalizedImport(withSchedule({ anchorDay }))).toEqual([
					`${OWNER} has an invalid anchor day ${anchorDay}.`,
				]);
			});

			it.each([1, 31])("accepts the anchor day %i", (anchorDay) => {
				expect(validateNormalizedImport(withSchedule({ anchorDay }))).toEqual(
					[],
				);
			});
		});

		describe("split lines", () => {
			it("rejects split lines that don't add up to the amount", () => {
				const data = withSchedule({
					amount: -1000,
					categoryRef: null,
					splits: [
						makeScheduledSplit({ ref: "s1", amount: -600 }),
						makeScheduledSplit({ ref: "s2", amount: -300 }),
					],
				});
				expect(validateNormalizedImport(data)).toEqual([
					`${OWNER}: Split amounts must sum to the scheduled amount.`,
				]);
			});

			it("rejects a split schedule that also has a Category", () => {
				const data = withSchedule({
					categoryRef: "category-1",
					splits: [makeScheduledSplit()],
				});
				expect(validateNormalizedImport(data)).toEqual([
					`${OWNER}: A split schedule cannot have a parent category.`,
				]);
			});

			it("rejects a split schedule that also has a transfer", () => {
				const data = withSchedule(
					{
						categoryRef: null,
						transferAccountRef: "account-2",
						splits: [makeScheduledSplit()],
					},
					{ accounts: [makeAccount(), makeAccount({ ref: "account-2" })] },
				);
				expect(validateNormalizedImport(data)).toEqual([
					`${OWNER}: A split schedule cannot have a top-level transfer.`,
				]);
			});

			it.each<[string, Parameters<typeof makeScheduledSplit>[0]]>([
				["Payee", { payeeRef: "missing" }],
				["Category", { categoryRef: "missing" }],
				["account", { transferAccountRef: "missing" }],
				["Tag", { tagRefs: ["missing"] }],
			])("rejects a split line with a missing %s", (kind, line) => {
				const data = withSchedule({
					categoryRef: null,
					splits: [makeScheduledSplit(line)],
				});
				expect(validateNormalizedImport(data)).toEqual([
					`Scheduled Transaction split line scheduled-split-1 refers to a missing ${kind} (missing).`,
				]);
			});

			it("rejects a split line that transfers to its schedule's own account", () => {
				const data = withSchedule({
					categoryRef: null,
					splits: [makeScheduledSplit({ transferAccountRef: "account-1" })],
				});
				expect(validateNormalizedImport(data)).toEqual([
					"Scheduled Transaction split line scheduled-split-1 transfers to its schedule's own account.",
				]);
			});

			it("rejects two split lines that share a ref across schedules", () => {
				const data = makeNormalizedImport({
					scheduledTransactions: [
						makeScheduledTransaction({
							ref: "a",
							categoryRef: null,
							splits: [makeScheduledSplit()],
						}),
						makeScheduledTransaction({
							ref: "b",
							categoryRef: null,
							splits: [makeScheduledSplit()],
						}),
					],
				});
				expect(validateNormalizedImport(data)).toEqual([
					"Two Scheduled Transaction split lines share the id scheduled-split-1.",
				]);
			});
		});

		describe("refs", () => {
			it.each<[string, Parameters<typeof makeScheduledTransaction>[0]]>([
				["account", { accountRef: "missing" }],
				["account", { transferAccountRef: "missing" }],
				["Payee", { payeeRef: "missing" }],
				["Category", { categoryRef: "missing" }],
				["Tag", { tagRefs: ["missing"] }],
			])("rejects a schedule with a missing %s", (kind, overrides) => {
				expect(validateNormalizedImport(withSchedule(overrides))).toEqual([
					`${OWNER} refers to a missing ${kind} (missing).`,
				]);
			});

			it("rejects a schedule that transfers to its own account", () => {
				expect(
					validateNormalizedImport(
						withSchedule({
							transferAccountRef: "account-1",
							categoryRef: null,
						}),
					),
				).toEqual([`${OWNER} transfers to its own account.`]);
			});

			it("rejects two schedules that share a ref", () => {
				const data = makeNormalizedImport({
					scheduledTransactions: [
						makeScheduledTransaction(),
						makeScheduledTransaction(),
					],
				});
				expect(validateNormalizedImport(data)).toEqual([
					"Two Scheduled Transactions share the id schedule-1.",
				]);
			});
		});

		describe("occurrences", () => {
			it("rejects an occurrence on an invalid date", () => {
				const data = withSchedule({
					occurrences: [makeScheduleOccurrence({ date: "2025-02-30" })],
				});
				expect(validateNormalizedImport(data)).toEqual([
					`${OWNER} has an occurrence on an invalid date 2025-02-30.`,
				]);
			});

			it.each(["posted", "skipped"] as const)(
				"rejects a %s occurrence that has a linked transaction",
				(status) => {
					const data = withSchedule(
						{
							occurrences: [
								makeScheduleOccurrence({
									status,
									linkedTransactionRef: "transaction-1",
								}),
							],
						},
						{ transactions: [makeTransaction()] },
					);
					expect(validateNormalizedImport(data)).toEqual([
						`${OWNER}'s ${status} occurrence on 2025-01-01 has a linked transaction.`,
					]);
				},
			);

			it("rejects a linked occurrence whose transaction doesn't exist", () => {
				const data = withSchedule({
					occurrences: [
						makeScheduleOccurrence({
							status: "linked",
							linkedTransactionRef: "missing",
						}),
					],
				});
				expect(validateNormalizedImport(data)).toEqual([
					`${OWNER}'s occurrence on 2025-01-01 refers to a missing transaction (missing).`,
				]);
			});

			it("accepts a linked occurrence whose transaction was deleted (null ref)", () => {
				const data = withSchedule({
					occurrences: [makeScheduleOccurrence({ status: "linked" })],
				});
				expect(validateNormalizedImport(data)).toEqual([]);
			});

			describe("Occurrence Links", () => {
				const HELD =
					"An Occurrence Link needs a transaction that is not held by another occurrence's Link";
				const POSTED =
					"An Occurrence Link needs a transaction that was not posted from a Scheduled Transaction";
				const link = (date: string) =>
					makeScheduleOccurrence({
						date,
						status: "linked",
						linkedTransactionRef: "transaction-1",
					});

				it("rejects two occurrences of one schedule that Link one transaction", () => {
					const data = withSchedule(
						{ occurrences: [link("2025-01-01"), link("2025-02-01")] },
						{ transactions: [makeTransaction()] },
					);
					expect(validateNormalizedImport(data)).toEqual([
						`${OWNER}'s occurrence on 2025-01-01: ${HELD}.`,
						`${OWNER}'s occurrence on 2025-02-01: ${HELD}.`,
					]);
				});

				it("rejects occurrences of two schedules that Link one transaction", () => {
					const data = makeNormalizedImport({
						transactions: [makeTransaction()],
						scheduledTransactions: [
							makeScheduledTransaction({
								occurrences: [link("2025-01-01")],
							}),
							makeScheduledTransaction({
								ref: "schedule-2",
								occurrences: [link("2025-01-01")],
							}),
						],
					});
					expect(validateNormalizedImport(data)).toEqual([
						`${OWNER}'s occurrence on 2025-01-01: ${HELD}.`,
						`Scheduled Transaction schedule-2's occurrence on 2025-01-01: ${HELD}.`,
					]);
				});

				it("rejects a Link to a transaction posted from a schedule", () => {
					const data = withSchedule(
						{ occurrences: [link("2025-01-01")] },
						{
							transactions: [makeTransaction({ scheduleRef: "schedule-1" })],
						},
					);
					expect(validateNormalizedImport(data)).toEqual([
						`${OWNER}'s occurrence on 2025-01-01: ${POSTED}.`,
					]);
				});

				it("doesn't count an occurrence that isn't linked as holding the transaction", () => {
					const data = withSchedule(
						{
							occurrences: [
								link("2025-01-01"),
								makeScheduleOccurrence({
									date: "2025-02-01",
									status: "skipped",
									linkedTransactionRef: "transaction-1",
								}),
							],
						},
						{ transactions: [makeTransaction()] },
					);
					expect(validateNormalizedImport(data)).toEqual([
						`${OWNER}'s skipped occurrence on 2025-02-01 has a linked transaction.`,
					]);
				});
			});

			it("rejects the same occurrence date twice", () => {
				const data = withSchedule({
					occurrences: [
						makeScheduleOccurrence(),
						makeScheduleOccurrence({ status: "skipped" }),
					],
				});
				expect(validateNormalizedImport(data)).toEqual([
					`${OWNER} records the same occurrence date twice.`,
				]);
			});
		});
	});

	describe("Account Balance Snapshots", () => {
		it("accepts a snapshot built from the defaults", () => {
			const data = makeNormalizedImport({
				balanceSnapshots: [makeBalanceSnapshot()],
			});
			expect(validateNormalizedImport(data)).toEqual([]);
		});

		it("rejects a snapshot for a missing account", () => {
			const data = makeNormalizedImport({
				balanceSnapshots: [makeBalanceSnapshot({ accountRef: "missing" })],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"An Account Balance Snapshot refers to a missing account (missing).",
			]);
		});

		it("rejects a snapshot with an invalid date", () => {
			const data = makeNormalizedImport({
				balanceSnapshots: [makeBalanceSnapshot({ date: "2025-02-30" })],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"An Account Balance Snapshot has an invalid date 2025-02-30.",
			]);
		});

		it("rejects two snapshots for one account on one date", () => {
			const data = makeNormalizedImport({
				balanceSnapshots: [
					makeBalanceSnapshot(),
					makeBalanceSnapshot({ balance: 20_000, source: "csv" }),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"An account has two Account Balance Snapshots for 2025-01-31.",
			]);
		});

		it("accepts the same date on different accounts", () => {
			const data = makeNormalizedImport({
				accounts: [makeAccount(), makeAccount({ ref: "account-2" })],
				balanceSnapshots: [
					makeBalanceSnapshot(),
					makeBalanceSnapshot({ accountRef: "account-2" }),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([]);
		});
	});

	describe("Planned", () => {
		const forecast = (
			plannedEntries: Parameters<typeof makePlannedEntry>[0][],
			extra: NormalizedImportOverrides = {},
		) =>
			makeNormalizedImport({
				mode: "forecast",
				plannedEntries: plannedEntries.map(makePlannedEntry),
				...extra,
			});

		it("accepts Planned on a Category, an expense Category Group and the Flex Budget", () => {
			const data = forecast([
				{},
				{ target: { kind: "category_group", groupRef: "group-1" } },
				{ target: { kind: "flex_budget" }, entryKind: "from" },
			]);
			expect(validateNormalizedImport(data)).toEqual([]);
		});

		it("rejects Planned for a missing Category", () => {
			const data = forecast([
				{ target: { kind: "category", categoryRef: "missing" } },
			]);
			expect(validateNormalizedImport(data)).toEqual([
				"Planned for 2025-01 refers to a missing Category (missing).",
			]);
		});

		it("rejects Planned for a missing Category Group", () => {
			const data = forecast([
				{ target: { kind: "category_group", groupRef: "missing" } },
			]);
			expect(validateNormalizedImport(data)).toEqual([
				"Planned for 2025-01 refers to a missing Category Group (missing).",
			]);
		});

		it("rejects Planned on a Category Group that isn't an expense group", () => {
			const data = forecast(
				[{ target: { kind: "category_group", groupRef: "income-1" } }],
				{
					categoryGroups: [
						makeCategoryGroup(),
						makeCategoryGroup({ ref: "income-1", name: "Pay", kind: "income" }),
					],
				},
			);
			expect(validateNormalizedImport(data)).toEqual([
				'Planned for 2025-01 refers to Category Group "Pay", which isn\'t an expense group.',
			]);
		});

		it("rejects Planned on a Category in a Credit Card Payment Category Group", () => {
			const data = forecast([{}], {
				categoryGroups: [
					makeCategoryGroup({ name: "Cards", kind: "cc_payment" }),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([
				'Category Group "Cards": Credit Card Payment category groups are not allowed in Forecast Mode',
				'Planned for 2025-01 refers to Category "Rent", which is a Credit Card Payment Category.',
			]);
		});

		it("accepts Planned on a Category in an income Category Group", () => {
			const data = forecast([{}], {
				categoryGroups: [makeCategoryGroup({ kind: "income" })],
			});
			expect(validateNormalizedImport(data)).toEqual([]);
		});

		it("rejects an invalid month", () => {
			expect(
				validateNormalizedImport(forecast([{ month: "2025-13" }])),
			).toEqual(["Planned has an invalid month 2025-13."]);
		});

		it("rejects a negative amount", () => {
			expect(validateNormalizedImport(forecast([{ amount: -1 }]))).toEqual([
				"Planned for 2025-01 is negative (-1).",
			]);
		});

		it("accepts a Planned amount of 0", () => {
			expect(validateNormalizedImport(forecast([{ amount: 0 }]))).toEqual([]);
		});

		it("rejects Planned stored twice for one target, entry kind and month", () => {
			const data = forecast([{}, { amount: 200 }]);
			expect(validateNormalizedImport(data)).toEqual([
				"A Category, Category Group or the Flex Budget has Planned stored twice for 2025-01.",
			]);
		});

		it("accepts Planned on one target in different entry kinds or months", () => {
			const data = forecast([{}, { entryKind: "from" }, { month: "2025-02" }]);
			expect(validateNormalizedImport(data)).toEqual([]);
		});
	});

	describe("Move Rollovers", () => {
		const forecast = (
			rolloverMoves: Parameters<typeof makeRolloverMove>[0][],
		) =>
			makeNormalizedImport({
				mode: "forecast",
				rolloverMoves: rolloverMoves.map(makeRolloverMove),
			});
		const MOVE = "A Move Rollover in 2025-01";

		it("accepts a Move from a Category to the Flex Budget, and a negative amount", () => {
			expect(
				validateNormalizedImport(
					forecast([{}, { amount: -100, month: "2025-02" }]),
				),
			).toEqual([]);
		});

		it("rejects a Move from a missing target", () => {
			const data = forecast([
				{ from: { kind: "category", categoryRef: "missing" } },
			]);
			expect(validateNormalizedImport(data)).toEqual([
				`${MOVE} refers to a missing Category (missing).`,
			]);
		});

		describe("Category in a non-expense Category Group", () => {
			const incomeGroups = {
				categoryGroups: [makeCategoryGroup({ kind: "income" })],
			};
			const move = (overrides: Parameters<typeof makeRolloverMove>[0]) =>
				makeNormalizedImport({
					mode: "forecast",
					...incomeGroups,
					rolloverMoves: [makeRolloverMove(overrides)],
				});

			it("rejects a Move from such a Category", () => {
				expect(validateNormalizedImport(move({}))).toEqual([
					`${MOVE} refers to Category "Rent", which isn't an expense Category.`,
				]);
			});

			it("rejects a Move to such a Category", () => {
				const data = move({
					from: { kind: "flex_budget" },
					to: { kind: "category", categoryRef: "category-1" },
				});
				expect(validateNormalizedImport(data)).toEqual([
					`${MOVE} refers to Category "Rent", which isn't an expense Category.`,
				]);
			});

			it("rejects both sides of a Move between such Categories", () => {
				const data = makeNormalizedImport({
					mode: "forecast",
					...incomeGroups,
					categories: [
						makeCategory(),
						makeCategory({ ref: "category-2", name: "Bonus" }),
					],
					rolloverMoves: [
						makeRolloverMove({
							to: { kind: "category", categoryRef: "category-2" },
						}),
					],
				});
				expect(validateNormalizedImport(data)).toEqual([
					`${MOVE} refers to Category "Rent", which isn't an expense Category.`,
					`${MOVE} refers to Category "Bonus", which isn't an expense Category.`,
				]);
			});

			it("accepts a Move between expense Categories", () => {
				const data = makeNormalizedImport({
					mode: "forecast",
					categories: [
						makeCategory(),
						makeCategory({ ref: "category-2", name: "Food" }),
					],
					rolloverMoves: [
						makeRolloverMove({
							to: { kind: "category", categoryRef: "category-2" },
						}),
					],
				});
				expect(validateNormalizedImport(data)).toEqual([]);
			});
		});

		it("rejects a Move to a missing target", () => {
			const data = forecast([
				{ to: { kind: "category_group", groupRef: "missing" } },
			]);
			expect(validateNormalizedImport(data)).toEqual([
				`${MOVE} refers to a missing Category Group (missing).`,
			]);
		});

		it("rejects an invalid month", () => {
			expect(
				validateNormalizedImport(forecast([{ month: "2025-13" }])),
			).toEqual(["A Move Rollover has an invalid month 2025-13."]);
		});

		it("rejects an amount of 0", () => {
			expect(validateNormalizedImport(forecast([{ amount: 0 }]))).toEqual([
				`${MOVE} moves an amount of 0.`,
			]);
		});

		it("rejects a Move from a target to itself", () => {
			const data = forecast([
				{
					from: { kind: "category", categoryRef: "category-1" },
					to: { kind: "category", categoryRef: "category-1" },
				},
			]);
			expect(validateNormalizedImport(data)).toEqual([
				`${MOVE} moves Rollover from a target to itself.`,
			]);
		});

		it("rejects Move Rollovers in a Zero-Based Mode Budget", () => {
			const data = makeNormalizedImport({
				mode: "zero_based",
				rolloverMoves: [makeRolloverMove()],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"This Zero-Based Mode Budget has Move Rollovers, which only Forecast Mode uses.",
			]);
		});
	});

	describe("Reset Rollovers", () => {
		const forecast = (
			rolloverResets: Parameters<typeof makeRolloverReset>[0][],
		) =>
			makeNormalizedImport({
				mode: "forecast",
				rolloverResets: rolloverResets.map(makeRolloverReset),
			});

		it("accepts a Reset, and the same target in different months", () => {
			expect(
				validateNormalizedImport(forecast([{}, { month: "2025-02" }])),
			).toEqual([]);
		});

		it("rejects a Reset for a missing target", () => {
			const data = forecast([
				{ target: { kind: "category", categoryRef: "missing" } },
			]);
			expect(validateNormalizedImport(data)).toEqual([
				"A Reset Rollover in 2025-01 refers to a missing Category (missing).",
			]);
		});

		it("rejects an invalid month", () => {
			expect(
				validateNormalizedImport(forecast([{ month: "2025-13" }])),
			).toEqual(["A Reset Rollover has an invalid month 2025-13."]);
		});

		it("rejects a Reset on a Category in a non-expense Category Group", () => {
			const data = makeNormalizedImport({
				mode: "forecast",
				categoryGroups: [makeCategoryGroup({ kind: "income" })],
				rolloverResets: [makeRolloverReset()],
			});
			expect(validateNormalizedImport(data)).toEqual([
				'A Reset Rollover in 2025-01 refers to Category "Rent", which isn\'t an expense Category.',
			]);
		});

		it("rejects two Resets for one target in one month", () => {
			const data = forecast([{}, { balance: 500 }]);
			expect(validateNormalizedImport(data)).toEqual([
				"A Category, Category Group or the Flex Budget has two Reset Rollovers in 2025-01.",
			]);
		});

		it("rejects Reset Rollovers in a Zero-Based Mode Budget", () => {
			const data = makeNormalizedImport({
				mode: "zero_based",
				rolloverResets: [makeRolloverReset()],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"This Zero-Based Mode Budget has Reset Rollovers, which only Forecast Mode uses.",
			]);
		});
	});

	describe("Targets", () => {
		const zeroBased = (
			targets: Parameters<typeof makeTarget>[0][],
			extra: NormalizedImportOverrides = {},
		) =>
			makeNormalizedImport({
				mode: "zero_based",
				targets: targets.map(makeTarget),
				...extra,
			});
		const cardPayoff = {
			cadence: "custom",
			rolloverBehavior: "cc_payoff_by_date",
			amount: 0,
			targetDate: "2025-12-15",
		} as const;

		it("accepts a Target built from the defaults", () => {
			expect(validateNormalizedImport(zeroBased([{}]))).toEqual([]);
		});

		it("rejects a Target on a missing Category", () => {
			expect(
				validateNormalizedImport(zeroBased([{ categoryRef: "missing" }])),
			).toEqual(["A Target refers to a missing Category (missing)."]);
		});

		it("rejects a definition OpenBudget doesn't accept", () => {
			expect(validateNormalizedImport(zeroBased([{ amount: -1 }]))).toEqual([
				'The Monthly Target on Category "Rent" isn\'t one OpenBudget accepts.',
			]);
		});

		it("rejects a card payoff Target on a Category that isn't a Credit Card Payment Category", () => {
			expect(validateNormalizedImport(zeroBased([cardPayoff]))).toEqual([
				'The Custom Target on Category "Rent" needs a Credit Card Payment Category.',
			]);
		});

		it("accepts a card payoff Target on a Category linked to a card", () => {
			const data = zeroBased([cardPayoff], {
				accounts: [
					makeAccount(),
					makeAccount({ ref: "card-1", name: "Visa", type: "credit_card" }),
				],
				categories: [makeCategory({ linkedAccountRef: "card-1" })],
			});
			expect(validateNormalizedImport(data)).toEqual([]);
		});

		it("rejects two Targets on one Category", () => {
			expect(
				validateNormalizedImport(zeroBased([{}, { amount: 700 }])),
			).toEqual(['Category "Rent" has two Targets.']);
		});

		it("rejects Targets in a Forecast Mode Budget", () => {
			const data = makeNormalizedImport({
				mode: "forecast",
				targets: [makeTarget()],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"This Forecast Mode Budget has Targets, which only Zero-Based Mode uses.",
			]);
		});
	});

	describe("Target Snoozes", () => {
		const zeroBased = (
			targetSnoozes: Parameters<typeof makeTargetSnooze>[0][],
			targets = [makeTarget()],
		) =>
			makeNormalizedImport({
				mode: "zero_based",
				targets,
				targetSnoozes: targetSnoozes.map(makeTargetSnooze),
			});

		it("accepts a Snooze on a Category with a Target", () => {
			expect(validateNormalizedImport(zeroBased([{}]))).toEqual([]);
		});

		it("accepts the same Category snoozed in different months", () => {
			expect(
				validateNormalizedImport(zeroBased([{}, { month: "2025-02" }])),
			).toEqual([]);
		});

		it("rejects a Snooze for a missing Category", () => {
			expect(
				validateNormalizedImport(zeroBased([{ categoryRef: "missing" }])),
			).toEqual([
				"A Target Snooze for 2025-01 refers to a missing Category (missing).",
				"A Target Snooze for 2025-01 refers to a Category without a Target (missing).",
			]);
		});

		it("rejects an invalid month", () => {
			expect(
				validateNormalizedImport(zeroBased([{ month: "2025-13" }])),
			).toEqual(["A Target Snooze for 2025-13 has an invalid month 2025-13."]);
		});

		it("rejects a Snooze on a Category without a Target", () => {
			expect(validateNormalizedImport(zeroBased([{}], []))).toEqual([
				"A Target Snooze for 2025-01 refers to a Category without a Target (category-1).",
			]);
		});

		it("rejects a Category snoozed twice for one month", () => {
			expect(validateNormalizedImport(zeroBased([{}, {}]))).toEqual([
				"A Target is snoozed twice for 2025-01 (category-1).",
			]);
		});

		it("rejects Target Snoozes in a Forecast Mode Budget", () => {
			const data = makeNormalizedImport({
				mode: "forecast",
				targetSnoozes: [makeTargetSnooze()],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"This Forecast Mode Budget has Target Snoozes, which only Zero-Based Mode uses.",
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
				plannedEntries: [makePlannedEntry()],
			});
			expect(validateNormalizedImport(data)).toEqual([
				"This Zero-Based Mode Budget has Planned amounts, which only Forecast Mode uses.",
			]);
		});
	});

	describe("Budget settings against the Budget Mode", () => {
		it("refuses a Reference Monthly Income in a Forecast Mode Budget", () => {
			const data = makeNormalizedImport({
				mode: "forecast",
				budget: { referenceMonthlyIncome: 500_000 },
			});
			expect(validateNormalizedImport(data)).toEqual([
				"The Budget: Reference Monthly Income is only available in Zero-Based Mode",
			]);
		});

		it("refuses a Forecast Layout other than Flex in a Zero-Based Mode Budget", () => {
			const data = makeNormalizedImport({
				mode: "zero_based",
				budget: { forecastLayout: "category", flexLayoutInitialized: false },
			});
			expect(validateNormalizedImport(data)).toEqual([
				"The Budget: Category Layout is only allowed in Forecast Mode",
			]);
		});

		it("refuses an initialized Flex Layout in a Zero-Based Mode Budget", () => {
			const data = makeNormalizedImport({
				mode: "zero_based",
				budget: { forecastLayout: "flex", flexLayoutInitialized: true },
			});
			expect(validateNormalizedImport(data)).toEqual([
				"The Budget: An initialized Flex Layout is only allowed in Forecast Mode",
			]);
		});

		it("reports every setting the Budget Mode can't hold", () => {
			const data = makeNormalizedImport({
				mode: "zero_based",
				budget: { forecastLayout: "category", flexLayoutInitialized: true },
			});
			expect(validateNormalizedImport(data)).toHaveLength(2);
		});

		it.each([
			[
				"a Reference Monthly Income in Zero-Based Mode",
				"zero_based",
				{
					referenceMonthlyIncome: 500_000,
					forecastLayout: "flex",
					flexLayoutInitialized: false,
				},
			],
			[
				"Category Layout with Flex Layout initialized in Forecast Mode",
				"forecast",
				{ forecastLayout: "category", flexLayoutInitialized: true },
			],
			[
				"Flex Layout not yet initialized in Forecast Mode",
				"forecast",
				{ forecastLayout: "flex", flexLayoutInitialized: false },
			],
		] as const)("accepts %s", (_label, mode, budget) => {
			expect(
				validateNormalizedImport(makeNormalizedImport({ mode, budget })),
			).toEqual([]);
		});
	});

	describe("Transaction Rules", () => {
		const OWNER = 'Transaction Rule "Rent"';
		const withRule = (
			rule: Parameters<typeof makeTransactionRule>[0],
			extra: NormalizedImportOverrides = {},
		) =>
			makeNormalizedImport({
				transactionRules: [makeTransactionRule(rule)],
				...extra,
			});

		it.each(MODES)(
			"accepts a rule built from the defaults in %s mode",
			(mode) => {
				expect(validateNormalizedImport(withRule({}, { mode }))).toEqual([]);
			},
		);

		it("accepts a rule naming Payees, Categories, Tags, a closed account and a Reviewer", () => {
			const data = withRule(
				{
					conditions: [
						{
							field: "payee",
							enabled: true,
							operator: "is",
							payeeIds: ["payee-1"],
						},
						{
							field: "account",
							enabled: true,
							operator: "is_not",
							accountIds: ["account-2"],
						},
						{
							field: "category",
							enabled: true,
							operator: "is",
							categoryIds: ["category-1"],
						},
						{
							field: "tags",
							enabled: true,
							operator: "has_any",
							tagIds: ["tag-1"],
						},
					],
					actions: {
						setPayeeId: "payee-1",
						classification: {
							type: "convertToTransfer",
							targetAccountId: "account-2",
						},
						addTagIds: ["tag-1"],
						removeTagIds: [],
						setReviewStatus: {
							status: "needs_review",
							reviewerId: "source-user-1",
						},
					},
				},
				{
					accounts: [
						makeAccount(),
						makeAccount({
							ref: "account-2",
							name: "Old Savings",
							closed: true,
						}),
					],
					payees: [makePayee()],
					tags: [makeTag()],
				},
			);
			expect(validateNormalizedImport(data)).toEqual([]);
		});

		describe("createTransactionRuleInput", () => {
			it("rejects a rule with no conditions", () => {
				const errors = validateNormalizedImport(withRule({ conditions: [] }));
				expect(errors).toEqual([
					expect.stringMatching(
						/^Transaction Rule "Rent" isn't one OpenBudget accepts \(.+\)\.$/,
					),
				]);
			});

			it("rejects a rule with a blank name", () => {
				const errors = validateNormalizedImport(withRule({ name: "   " }));
				expect(errors).toEqual([
					expect.stringMatching(
						/^Transaction Rule " {3}" isn't one OpenBudget accepts \(.+\)\.$/,
					),
				]);
			});

			it("rejects a rule setting the Payee by both ID and name", () => {
				const data = withRule(
					{
						actions: {
							setPayeeId: "payee-1",
							setPayeeName: "Landlord",
							classification: { type: "unchanged" },
							addTagIds: [],
							removeTagIds: [],
						},
					},
					{ payees: [makePayee()] },
				);
				expect(validateNormalizedImport(data)).toEqual([
					`${OWNER} isn't one OpenBudget accepts (Set the Payee by ID or by name, not both).`,
				]);
			});

			it("rejects an Amount between condition whose minimum exceeds its maximum", () => {
				const data = withRule({
					conditions: [
						{
							field: "amount",
							enabled: true,
							direction: "outflow",
							operator: "between",
							min: 5000,
							max: 1000,
						},
					],
				});
				expect(validateNormalizedImport(data)).toEqual([
					`${OWNER} isn't one OpenBudget accepts (Amount between needs a minimum no larger than its maximum).`,
				]);
			});

			it("accepts unresolved blank slots only when disabled and warned", () => {
				const unresolved = {
					conditions: [
						{
							field: "category" as const,
							enabled: true,
							operator: "is_not" as const,
							categoryIds: [],
						},
					],
					actions: {
						classification: {
							type: "autoSplit" as const,
							mode: "percent" as const,
							lines: [
								{
									categoryId: "",
									payeeId: null,
									memo: null,
									tagIds: [],
									share: { type: "percent" as const, basisPoints: 5000 },
								},
								{
									categoryId: "category-1",
									payeeId: null,
									memo: null,
									tagIds: [],
									share: { type: "percent" as const, basisPoints: 5000 },
								},
							],
						},
						addTagIds: [],
						removeTagIds: [],
					},
				};

				expect(
					validateNormalizedImport(
						withRule({
							...unresolved,
							enabled: false,
							hasWarning: true,
							warningMessage: 'Category "Dining" was deleted.',
						}),
					),
				).toEqual([]);

				expect(
					validateNormalizedImport(
						withRule({ ...unresolved, enabled: true, hasWarning: true }),
					),
				).toEqual([
					`${OWNER} isn't one OpenBudget accepts (Transaction Rules with unresolved references must be disabled and flagged with a warning).`,
				]);

				expect(
					validateNormalizedImport(
						withRule({ ...unresolved, enabled: false, hasWarning: false }),
					),
				).toEqual([
					`${OWNER} isn't one OpenBudget accepts (Transaction Rules with unresolved references must be disabled and flagged with a warning).`,
				]);
			});
		});

		describe("rule references", () => {
			it("rejects a rule linking to a Goal, which an import can't hold", () => {
				const data = withRule({
					actions: {
						classification: { type: "unchanged" },
						addTagIds: [],
						removeTagIds: [],
						linkGoalId: "goal-1",
						goalLinkKind: "contribution",
					},
				});
				expect(validateNormalizedImport(data)).toEqual([
					`${OWNER} refers to a missing Goal (goal-1).`,
				]);
			});

			it("accepts a rule with a Member attribution action", () => {
				const data = withRule({
					actions: {
						classification: { type: "unchanged" },
						addTagIds: [],
						removeTagIds: [],
						setMemberAttribution: { userId: "user-1" },
					},
				});
				expect(validateNormalizedImport(data)).toEqual([]);
			});

			it("accepts a rule with a Member attribution condition", () => {
				const data = withRule({
					conditions: [
						{
							field: "memberAttribution",
							enabled: true,
							operator: "is",
							userIds: ["user-1"],
						},
					],
				});
				expect(validateNormalizedImport(data)).toEqual([]);
			});
		});

		describe("autoSplitRuleIssues", () => {
			const splitLine = (
				share:
					| { type: "percent"; basisPoints: number }
					| { type: "fixed"; amount: number },
				overrides: Partial<{
					categoryId: string;
					payeeId: string | null;
					tagIds: string[];
				}> = {},
			) => ({
				categoryId: "category-1",
				payeeId: null,
				memo: null,
				tagIds: [],
				share,
				...overrides,
			});

			it("accepts a percent Auto-Split totaling 100%", () => {
				const data = withRule({
					actions: {
						classification: {
							type: "autoSplit",
							mode: "percent",
							lines: [
								splitLine({ type: "percent", basisPoints: 6000 }),
								splitLine({ type: "percent", basisPoints: 4000 }),
							],
						},
						addTagIds: [],
						removeTagIds: [],
					},
				});
				expect(validateNormalizedImport(data)).toEqual([]);
			});

			it("rejects a percent Auto-Split whose percentages don't total 100%", () => {
				const data = withRule({
					actions: {
						classification: {
							type: "autoSplit",
							mode: "percent",
							lines: [
								splitLine({ type: "percent", basisPoints: 6000 }),
								splitLine({ type: "percent", basisPoints: 3000 }),
							],
						},
						addTagIds: [],
						removeTagIds: [],
					},
				});
				expect(validateNormalizedImport(data)).toEqual([
					`${OWNER}: Auto-Split percentages must total 100% (now 90%).`,
				]);
			});

			it("rejects a fixed Auto-Split without a matching enabled Amount = condition", () => {
				const data = withRule({
					actions: {
						classification: {
							type: "autoSplit",
							mode: "fixed",
							lines: [
								splitLine({ type: "fixed", amount: 600 }),
								splitLine({ type: "fixed", amount: 400 }),
							],
						},
						addTagIds: [],
						removeTagIds: [],
					},
				});
				expect(validateNormalizedImport(data)).toEqual([
					`${OWNER}: A fixed Auto-Split needs an enabled Amount = condition equal to its lines' total.`,
				]);
			});

			it("accepts a fixed + remainder Auto-Split that only carries a non-blocking warning", () => {
				const data = withRule({
					actions: {
						classification: {
							type: "autoSplit",
							mode: "fixed_plus_percent_remainder",
							lines: [
								splitLine({ type: "fixed", amount: 500 }),
								splitLine({ type: "percent", basisPoints: 10000 }),
							],
						},
						addTagIds: [],
						removeTagIds: [],
					},
				});
				expect(validateNormalizedImport(data)).toEqual([]);
			});
		});

		describe("refs", () => {
			it.each<[string, Parameters<typeof makeTransactionRule>[0]]>([
				[
					"Payee",
					{
						conditions: [
							{
								field: "payee",
								enabled: true,
								operator: "is",
								payeeIds: ["missing"],
							},
						],
					},
				],
				[
					"Payee",
					{
						actions: {
							setPayeeId: "missing",
							classification: { type: "unchanged" },
							addTagIds: [],
							removeTagIds: [],
						},
					},
				],
				[
					"Category",
					{
						conditions: [
							{
								field: "category",
								enabled: true,
								operator: "is",
								categoryIds: ["missing"],
							},
						],
						actions: {
							classification: { type: "unchanged" },
							addTagIds: [],
							removeTagIds: [],
						},
					},
				],
				[
					"Category",
					{
						actions: {
							classification: { type: "setCategory", categoryId: "missing" },
							addTagIds: [],
							removeTagIds: [],
						},
					},
				],
				[
					"Tag",
					{
						conditions: [
							{
								field: "tags",
								enabled: true,
								operator: "has_any",
								tagIds: ["missing"],
							},
						],
					},
				],
				[
					"Tag",
					{
						actions: {
							classification: { type: "unchanged" },
							addTagIds: ["missing"],
							removeTagIds: [],
						},
					},
				],
				[
					"account",
					{
						conditions: [
							{
								field: "account",
								enabled: true,
								operator: "is",
								accountIds: ["missing"],
							},
						],
					},
				],
				[
					"account",
					{
						actions: {
							classification: {
								type: "convertToTransfer",
								targetAccountId: "missing",
							},
							addTagIds: [],
							removeTagIds: [],
						},
					},
				],
				[
					"Payee",
					{
						actions: {
							classification: {
								type: "autoSplit",
								mode: "percent",
								lines: [
									{
										categoryId: "category-1",
										payeeId: "missing",
										memo: null,
										tagIds: [],
										share: { type: "percent", basisPoints: 5000 },
									},
									{
										categoryId: "category-1",
										payeeId: null,
										memo: null,
										tagIds: [],
										share: { type: "percent", basisPoints: 5000 },
									},
								],
							},
							addTagIds: [],
							removeTagIds: [],
						},
					},
				],
				[
					"Category",
					{
						actions: {
							classification: {
								type: "autoSplit",
								mode: "percent",
								lines: [
									{
										categoryId: "missing",
										payeeId: null,
										memo: null,
										tagIds: [],
										share: { type: "percent", basisPoints: 5000 },
									},
									{
										categoryId: "category-1",
										payeeId: null,
										memo: null,
										tagIds: [],
										share: { type: "percent", basisPoints: 5000 },
									},
								],
							},
							addTagIds: [],
							removeTagIds: [],
						},
					},
				],
				[
					"Tag",
					{
						actions: {
							classification: {
								type: "autoSplit",
								mode: "percent",
								lines: [
									{
										categoryId: "category-1",
										payeeId: null,
										memo: null,
										tagIds: ["missing"],
										share: { type: "percent", basisPoints: 5000 },
									},
									{
										categoryId: "category-1",
										payeeId: null,
										memo: null,
										tagIds: [],
										share: { type: "percent", basisPoints: 5000 },
									},
								],
							},
							addTagIds: [],
							removeTagIds: [],
						},
					},
				],
			])("rejects a rule with a missing %s ref", (kind, overrides) => {
				expect(validateNormalizedImport(withRule(overrides))).toEqual([
					`${OWNER} refers to a missing ${kind} (missing).`,
				]);
			});
		});
	});

	describe("Focused Views", () => {
		const withView = (
			view: Parameters<typeof makeFocusedView>[0] = {},
			extra: NormalizedImportOverrides = {},
		) =>
			makeNormalizedImport({
				focusedViews: [makeFocusedView(view)],
				...extra,
			});

		it.each(MODES)(
			"accepts a Focused View built from the defaults in %s mode",
			(mode) => {
				expect(validateNormalizedImport(withView({}, { mode }))).toEqual([]);
			},
		);

		it("accepts a Focused View with no Categories", () => {
			expect(validateNormalizedImport(withView({ categoryRefs: [] }))).toEqual(
				[],
			);
		});

		it("rejects a Focused View with a blank name", () => {
			expect(validateNormalizedImport(withView({ name: "   " }))).toEqual([
				expect.stringMatching(
					/^Focused View " {3}" isn't one OpenBudget accepts \(.+\)\.$/,
				),
			]);
		});

		it("rejects a Focused View whose name exceeds the maximum length", () => {
			const longName = "x".repeat(FOCUSED_VIEW_NAME_MAX_LENGTH + 1);
			expect(validateNormalizedImport(withView({ name: longName }))).toEqual([
				expect.stringMatching(
					new RegExp(
						`^Focused View "${longName}" isn't one OpenBudget accepts \\(.+\\)\\.$`,
					),
				),
			]);
		});

		it("rejects a Focused View with an empty Category ref", () => {
			expect(
				validateNormalizedImport(withView({ categoryRefs: [""] })),
			).toEqual([
				expect.stringMatching(
					/^Focused View "Bills only" isn't one OpenBudget accepts \(.+\)\.$/,
				),
				'Focused View "Bills only" refers to a missing Category ().',
			]);
		});

		it("rejects a Focused View naming a missing Category", () => {
			expect(
				validateNormalizedImport(withView({ categoryRefs: ["missing"] })),
			).toEqual([
				'Focused View "Bills only" refers to a missing Category (missing).',
			]);
		});
	});

	describe("import mappings", () => {
		const withMapping = (
			mapping: Parameters<typeof makeImportMapping>[0] = {},
			extra: NormalizedImportOverrides = {},
		) =>
			makeNormalizedImport({
				importMappings: [makeImportMapping(mapping)],
				...extra,
			});

		it.each(MODES)("accepts CSV and OFX import mappings in %s mode", (mode) => {
			const data = makeNormalizedImport({
				mode,
				importMappings: [
					makeImportMapping(),
					makeImportMapping({
						name: "Card OFX",
						fileType: "ofx",
						columnMap: {},
					}),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([]);
		});

		it("rejects an import mapping with a blank name", () => {
			expect(validateNormalizedImport(withMapping({ name: "   " }))).toEqual([
				'Import mapping "   ": Mapping name is required.',
			]);
		});

		it("rejects an import mapping with an unsupported fileType", () => {
			expect(
				validateNormalizedImport(withMapping({ fileType: "qif" as never })),
			).toEqual([
				"Import mapping \"Bank CSV\": fileType must be 'csv' or 'ofx'.",
			]);
		});

		it("rejects an import mapping whose columnMap isn't an object", () => {
			expect(
				validateNormalizedImport(
					withMapping({
						columnMap: ["Date"] as unknown as Record<string, string>,
					}),
				),
			).toEqual(['Import mapping "Bank CSV": columnMap must be an object.']);
		});

		it("rejects a CSV import mapping without a date column", () => {
			expect(
				validateNormalizedImport(
					withMapping({ columnMap: { amount: "Amount" } }),
				),
			).toEqual([
				'Import mapping "Bank CSV": columnMap.date is required for CSV mappings.',
			]);
		});
	});

	describe("account rules", () => {
		it.each(TRACKING_ACCOUNT_TYPES)(
			"rejects an on-budget Tracking Account (%s)",
			(type) => {
				const data = makeNormalizedImport({
					accounts: [makeAccount({ name: "Home", type, onBudget: true })],
				});
				expect(validateNormalizedImport(data)).toEqual([
					'Account "Home": Tracking accounts must be off-budget',
				]);
			},
		);

		it.each(INVESTMENT_ACCOUNT_TYPES)(
			"rejects an on-budget Investment Account (%s) and accepts off-budget with valuation settings",
			(type) => {
				const invalid = makeNormalizedImport({
					accounts: [makeAccount({ name: "Portfolio", type, onBudget: true })],
				});
				expect(validateNormalizedImport(invalid)).toEqual([
					'Account "Portfolio": Investment accounts must be off-budget',
				]);

				const valid = makeNormalizedImport({
					accounts: [
						makeAccount({
							name: "Portfolio",
							type,
							onBudget: false,
							valuationMode: "balance_only",
							cashSettlementBalance: 2500,
						}),
					],
				});
				expect(validateNormalizedImport(valid)).toEqual([]);
			},
		);

		describe("loan terms", () => {
			const loanTerms = {
				aprBasisPoints: 600,
				minimumPayment: 40_000,
				monthlyEscrowFees: 5_000,
				paymentDueDay: 17,
			};
			const problems = (overrides: Partial<NormalizedAccount>) =>
				validateNormalizedImport(
					makeNormalizedImport({
						accounts: [
							makeAccount({
								name: "Debt",
								type: "loan_auto",
								onBudget: false,
								loanTerms,
								...overrides,
							}),
						],
					}),
				);

			it.each(LOAN_ACCOUNT_TYPES)("accepts a %s only off budget", (type) => {
				expect(problems({ type })).toEqual([]);
				expect(problems({ type, onBudget: true })).toEqual([
					'Account "Debt": Loan Accounts must be off-budget',
				]);
			});

			it.each<[Partial<NormalizedAccount>, string]>([
				[{ loanTerms: null }, "A Loan Account must have loan terms"],
				[{ type: "other_liability" }, "Loan terms apply only to Loan Accounts"],
				[
					{ loanTerms: { ...loanTerms, aprBasisPoints: 10_001 } },
					"APR cannot exceed 100%",
				],
				[
					{ loanTerms: { ...loanTerms, minimumPayment: -1 } },
					"Payments must be nonnegative",
				],
				[
					{ loanTerms: { ...loanTerms, paymentDueDay: 32 } },
					"Payment due day must be from 1 to 31, as a whole number",
				],
				[
					{ loanTerms: { ...loanTerms, monthlyEscrowFees: 40_001 } },
					"Escrow and fees are part of the minimum payment, so they can't exceed it",
				],
			])("rejects %j", (overrides, message) => {
				expect(problems(overrides)).toEqual([`Account "Debt": ${message}`]);
			});
		});

		describe("card terms", () => {
			const cardTerms = { aprBasisPoints: 1999, minimumPayment: 12_000 };
			const problems = (overrides: Partial<NormalizedAccount>) =>
				validateNormalizedImport(
					makeNormalizedImport({
						accounts: [
							makeAccount({
								name: "Visa",
								type: "credit_card",
								onBudget: true,
								cardTerms,
								...overrides,
							}),
						],
					}),
				);

			it("accepts them on a credit card Budget Account", () => {
				expect(problems({})).toEqual([]);
			});

			const notACard = "Card terms apply only to credit card Budget Accounts";

			it.each<[Partial<NormalizedAccount>, string]>([
				[
					{ cardTerms: { aprBasisPoints: 1999 } },
					"minimumPayment: Payments must be integer minor units",
				],
				[
					{ cardTerms: { minimumPayment: 12_000 } },
					"aprBasisPoints: APR must be an integer in basis points",
				],
				[
					{ cardTerms: { ...cardTerms, aprBasisPoints: 10_001 } },
					"aprBasisPoints: APR cannot exceed 100%",
				],
				[
					{ cardTerms: { ...cardTerms, minimumPayment: -1 } },
					"minimumPayment: Payments must be nonnegative",
				],
				[{ type: "checking" }, notACard],
				[{ onBudget: false }, notACard],
			])("rejects %j", (overrides, message) => {
				expect(problems(overrides)).toEqual([`Account "Visa": ${message}`]);
			});
		});

		it("permits default holdings/0 investment columns on non-investment accounts", () => {
			const data = makeNormalizedImport({
				accounts: [
					makeAccount({
						ref: "a1",
						name: "Checking",
						type: "checking",
						onBudget: true,
						valuationMode: "holdings",
						cashSettlementBalance: 0,
					}),
					makeAccount({
						ref: "a2",
						name: "House",
						type: "real_estate",
						onBudget: false,
						valuationMode: undefined,
						cashSettlementBalance: undefined,
					}),
				],
			});
			expect(validateNormalizedImport(data)).toEqual([]);
		});

		it("rejects non-default valuationMode or non-zero cashSettlementBalance on non-investment accounts", () => {
			const withBalanceOnly = makeNormalizedImport({
				accounts: [
					makeAccount({
						name: "Checking",
						type: "checking",
						onBudget: true,
						valuationMode: "balance_only",
					}),
				],
			});
			expect(validateNormalizedImport(withBalanceOnly)).toEqual([
				`Account "Checking": ${ACCOUNT_INVESTMENT_SETTINGS_REFUSAL_MESSAGE}`,
			]);

			const withCashSettlement = makeNormalizedImport({
				accounts: [
					makeAccount({
						name: "House",
						type: "real_estate",
						onBudget: false,
						cashSettlementBalance: 500,
					}),
				],
			});
			expect(validateNormalizedImport(withCashSettlement)).toEqual([
				`Account "House": ${ACCOUNT_INVESTMENT_SETTINGS_REFUSAL_MESSAGE}`,
			]);
		});

		it.each([1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])(
			"rejects invalid non-integer cashSettlementBalance (%s) on both investment and non-investment accounts",
			(cashSettlementBalance) => {
				const onChecking = makeNormalizedImport({
					accounts: [
						makeAccount({
							name: "Checking",
							type: "checking",
							onBudget: true,
							cashSettlementBalance,
						}),
					],
				});
				expect(validateNormalizedImport(onChecking)).toEqual([
					`Account "Checking": ${CASH_SETTLEMENT_BALANCE_INVALID_MESSAGE}`,
				]);

				const onInvestment = makeNormalizedImport({
					accounts: [
						makeAccount({
							name: "Brokerage",
							type: "inv_brokerage",
							onBudget: false,
							cashSettlementBalance,
						}),
					],
				});
				expect(validateNormalizedImport(onInvestment)).toEqual([
					`Account "Brokerage": ${CASH_SETTLEMENT_BALANCE_INVALID_MESSAGE}`,
				]);
			},
		);
	});

	describe("Investment Transactions", () => {
		const brokerage = makeAccount({
			name: "Brokerage",
			type: "inv_brokerage",
			onBudget: false,
		});
		const problems = (
			transaction: Partial<NormalizedInvestmentTransaction>,
			overrides: NormalizedImportOverrides = {},
		) =>
			validateNormalizedImport(
				makeNormalizedImport({
					accounts: [brokerage],
					investmentHoldings: [makeInvestmentHolding()],
					investmentTransactions: [makeInvestmentTransaction(transaction)],
					...overrides,
				}),
			);
		const cashOnly = {
			holdingRef: null,
			quantity: "0",
			unitPrice: 0,
			totalAmount: 500,
		};

		it.each<[string, Partial<NormalizedInvestmentTransaction>]>([
			["a buy", {}],
			["a sell with fees", { kind: "sell", fees: 100 }],
			["a buy whose Holding was deleted", { holdingRef: null }],
			["a buy in the currency its Holding had then", { currency: "EUR" }],
			[
				"a split",
				{ kind: "split", quantity: "2", unitPrice: 0, totalAmount: 0 },
			],
			[
				"a dividend on a Holding",
				{ ...cashOnly, kind: "dividend", holdingRef: "holding-1" },
			],
			["interest without a Holding", { ...cashOnly, kind: "interest" }],
			["a contribution", { ...cashOnly, kind: "contribution" }],
			["a withdrawal", { ...cashOnly, kind: "withdrawal" }],
		])("accepts %s", (_what, transaction) => {
			expect(problems(transaction)).toEqual([]);
		});

		it.each<[string, Partial<NormalizedInvestmentTransaction>, string]>([
			["an invalid date", { date: "2025-02-30" }, "valid YYYY-MM-DD date"],
			["a buy of nothing", { quantity: "0" }, "Quantity must be greater"],
			[
				"a total that isn't quantity times unit price",
				{ totalAmount: 99_999 },
				"total isn't its quantity times its unit price",
			],
			[
				"a split with an amount",
				{ kind: "split", quantity: "2", unitPrice: 0, totalAmount: 5 },
				"A split carries no amount",
			],
			[
				"a contribution on a Holding",
				{ ...cashOnly, kind: "contribution", holdingRef: "holding-1" },
				"A contribution has no holding",
			],
			["negative fees", { fees: -1 }, "non-negative integer"],
			["an unknown currency", { currency: "usd" }, "Invalid currency usd"],
			[
				"a missing Holding",
				{ holdingRef: "holding-9" },
				"missing Holding (holding-9)",
			],
			[
				"a missing account",
				{ accountRef: "account-9" },
				"missing account (account-9)",
			],
		])("rejects %s", (_what, transaction, message) => {
			expect(problems(transaction).join(" ")).toContain(message);
		});

		it("rejects an entry on another account's Holding", () => {
			expect(
				problems(
					{ accountRef: "account-2" },
					{ accounts: [brokerage, { ...brokerage, ref: "account-2" }] },
				),
			).toEqual([
				"An Investment Transaction on 2025-01-15 is on a Holding of another account.",
			]);
		});

		it("rejects an entry on an account that isn't an Investment Account", () => {
			expect(
				problems(
					{ holdingRef: null },
					{ accounts: [makeAccount()], investmentHoldings: [] },
				),
			).toEqual([
				"An Investment Transaction on 2025-01-15 belongs to an account that isn't an Investment Account.",
			]);
		});

		it("rejects two Holdings with the same id", () => {
			expect(
				problems(
					{},
					{
						investmentHoldings: [
							makeInvestmentHolding(),
							makeInvestmentHolding({ name: "Copy" }),
						],
					},
				),
			).toEqual(["Two Holdings share the id holding-1."]);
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

import { beforeEach, describe, expect, it } from "vitest";
import {
	budget,
	category,
	categoryGroup,
	financialAccount,
	payee,
	scheduledTransaction,
	scheduledTransactionSplit,
	transaction,
	transactionSplit,
	user,
} from "@/db/schema";
import { isUnusedPayee } from "@/lib/contracts/ledger";
import { AccountService } from "@/lib/services/account-service";
import { PayeeService } from "@/lib/services/payee-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

describe("PayeeService", () => {
	let db: ReturnType<typeof createTestDb>;
	let service: PayeeService;

	beforeEach(() => {
		db = createTestDb();
		service = new PayeeService(db);
		db.insert(user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		for (const id of ["budget", "other"]) {
			db.insert(budget).values({ id, name: id, createdBy: "owner" }).run();
			db.insert(categoryGroup)
				.values({ id: `group-${id}`, budgetId: id, name: "Group" })
				.run();
			db.insert(category)
				.values({ id: `cat-${id}`, groupId: `group-${id}`, name: "Category" })
				.run();
		}
	});

	it("trims and matches case-insensitively within a budget without overwriting existing settings", () => {
		const first = service.findOrCreateByName("budget", "  Grocery Store  ");
		expect(first).toMatchObject({
			name: "Grocery Store",
			autoCategoryId: null,
		});
		expect(
			service.findOrCreateByName("budget", "grocery STORE", "cat-budget"),
		).toEqual(first);
		expect(
			service.findOrCreateByName("other", "grocery store", "cat-other"),
		).toMatchObject({ budgetId: "other", autoCategoryId: "cat-other" });
		db.insert(payee)
			.values({ id: "padded", budgetId: "budget", name: "  Bakery  " })
			.run();
		expect(service.findOrCreateByName("budget", "bakery").id).toBe("padded");
		expect(() => service.findOrCreateByName("budget", " ")).toThrow(
			expect.objectContaining({ status: 400 }),
		);
	});

	it("lists sorted payees and searches case-insensitively for literal substrings", () => {
		for (const name of ["zBakery", "a% Market", "ALPHA", "a1 Market"])
			service.findOrCreateByName("budget", name);
		service.findOrCreateByName("other", "a% Market");
		expect(service.list("budget").map(({ name }) => name)).toEqual([
			"a% Market",
			"a1 Market",
			"ALPHA",
			"zBakery",
		]);
		expect(service.list("budget", " MARKET ").map(({ name }) => name)).toEqual([
			"a% Market",
			"a1 Market",
		]);
		expect(service.list("budget", "%").map(({ name }) => name)).toEqual([
			"a% Market",
		]);
	});

	it("folds Unicode payee names consistently for lookup and literal search", () => {
		const saved = service.findOrCreateByName("budget", " Épicerie ");
		service.findOrCreateByName("other", "Épicerie");
		expect(service.findOrCreateByName("budget", "épicerie")).toEqual(saved);
		expect(service.list("budget", " épIC ")).toEqual([saved]);
		expect(service.list("budget")).toEqual([saved]);
	});

	it("verifies payee and category ownership before updates or deletes", () => {
		const saved = service.findOrCreateByName("budget", "Store");
		expect(() =>
			service.findOrCreateByName("budget", "Another", "cat-other"),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() =>
			service.update(
				"budget",
				saved.id,
				{ autoCategoryId: "cat-other" },
				"editor",
			),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() =>
			service.update("other", saved.id, { name: "Wrong" }, "editor"),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() => service.delete("other", saved.id, "editor")).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(service.getById("budget", saved.id)).toEqual(saved);
		expect(
			service.update(
				"budget",
				saved.id,
				{ name: " New ", autoCategoryId: "cat-budget" },
				"owner",
			),
		).toMatchObject({ name: "New", autoCategoryId: "cat-budget" });
		expect(
			service.update("budget", saved.id, { autoCategoryId: null }, "editor")
				.autoCategoryId,
		).toBeNull();
		service.delete("budget", saved.id, "editor");
		expect(service.list("budget")).toEqual([]);
	});
	describe("reference counts", () => {
		beforeEach(() => {
			for (const id of ["budget", "other"])
				db.insert(financialAccount)
					.values({
						id: `acct-${id}`,
						budgetId: id,
						name: id,
						type: "checking",
					})
					.run();
		});

		const addTransaction = (
			id: string,
			payeeId: string | null,
			options: { accountId?: string; isHidden?: boolean } = {},
		) =>
			db
				.insert(transaction)
				.values({
					id,
					accountId: options.accountId ?? "acct-budget",
					date: "2026-01-01",
					amount: -1000,
					payeeId,
					isHidden: options.isHidden ?? false,
				})
				.run();
		const addSplit = (id: string, transactionId: string, payeeId: string) =>
			db
				.insert(transactionSplit)
				.values({ id, transactionId, payeeId, amount: -500 })
				.run();
		const addSchedule = (
			id: string,
			payeeId: string | null,
			options: {
				accountId?: string;
				status?: "active" | "paused" | "ended";
			} = {},
		) =>
			db
				.insert(scheduledTransaction)
				.values({
					id,
					accountId: options.accountId ?? "acct-budget",
					frequency: "monthly",
					nextDate: "2026-02-01",
					status: options.status ?? "active",
					amount: -1000,
					payeeId,
				})
				.run();
		const addScheduleSplit = (
			id: string,
			scheduledTransactionId: string,
			payeeId: string,
		) =>
			db
				.insert(scheduledTransactionSplit)
				.values({ id, scheduledTransactionId, payeeId, amount: -500 })
				.run();

		it("counts every kind of reference per payee, including hidden transactions and inactive schedules", () => {
			const store = service.findOrCreateByName("budget", "Store");
			const landlord = service.findOrCreateByName("budget", "Landlord");
			addTransaction("tx-1", store.id);
			addTransaction("tx-2", store.id, { isHidden: true });
			addTransaction("tx-3", landlord.id);
			addTransaction("tx-parent", null);
			addSplit("split-1", "tx-parent", store.id);
			addSplit("split-2", "tx-parent", landlord.id);
			addSplit("split-3", "tx-1", store.id);
			addSchedule("sched-1", landlord.id);
			addSchedule("sched-2", landlord.id, { status: "paused" });
			addSchedule("sched-3", landlord.id, { status: "ended" });
			addSchedule("sched-parent", null);
			addScheduleSplit("sched-split-1", "sched-parent", store.id);

			const counts = service.referenceCounts("budget");

			expect(counts.get(store.id)).toEqual({
				transactions: 2,
				splits: 2,
				scheduledTransactions: 0,
				scheduledSplits: 1,
				transactionRules: 0,
				total: 5,
			});
			expect(counts.get(landlord.id)).toEqual({
				transactions: 1,
				splits: 1,
				scheduledTransactions: 3,
				scheduledSplits: 0,
				transactionRules: 0,
				total: 5,
			});
		});

		it("counts distinct Transaction Rules per Payee across criteria, setPayeeId, and Auto-Split lines while ignoring setPayeeName", () => {
			const costco = service.findOrCreateByName("budget", "Costco");
			const cornerShop = service.findOrCreateByName("budget", "Corner Shop");
			const unused = service.findOrCreateByName("budget", "Unused");
			const foreign = service.findOrCreateByName("other", "Foreign Costco");
			const rules = new TransactionRuleService(db);

			// Single rule naming Costco in two slots (IF Payee is Costco + Auto-Split line payeeId = Costco) counts once.
			rules.create(
				"budget",
				{
					name: "Costco wholesale split",
					conditions: [
						{
							field: "payee",
							operator: "is",
							payeeIds: [costco.id],
						},
					],
					actions: {
						classification: {
							type: "autoSplit",
							mode: "percent",
							lines: [
								{
									categoryId: "cat-budget",
									payeeId: costco.id,
									share: { type: "percent", basisPoints: 7000 },
								},
								{
									categoryId: "cat-budget",
									payeeId: cornerShop.id,
									share: { type: "percent", basisPoints: 3000 },
								},
							],
						},
					},
				},
				"owner",
			);

			// Second rule using setPayeeName: "Unused" and payee contains does not count toward Unused.
			rules.create(
				"budget",
				{
					name: "Dynamic name rule",
					conditions: [
						{ field: "payee", operator: "contains", value: "Unused" },
					],
					actions: { setPayeeName: "Unused" },
				},
				"owner",
			);

			// Disabled rule naming Corner Shop in is_not and setPayeeId still counts once for Corner Shop.
			rules.create(
				"budget",
				{
					name: "Disabled Corner Shop rule",
					enabled: false,
					conditions: [
						{
							field: "payee",
							enabled: false,
							operator: "is_not",
							payeeIds: [cornerShop.id],
						},
					],
					actions: { setPayeeId: cornerShop.id },
				},
				"owner",
			);

			// Another budget's rule does not affect this budget.
			rules.create(
				"other",
				{
					name: "Foreign rule",
					conditions: [
						{ field: "payee", operator: "is", payeeIds: [foreign.id] },
					],
					actions: { setHidden: true },
				},
				"owner",
			);

			const counts = service.referenceCounts("budget");
			expect(counts.get(costco.id)).toEqual({
				transactions: 0,
				splits: 0,
				scheduledTransactions: 0,
				scheduledSplits: 0,
				transactionRules: 1,
				total: 1,
			});
			expect(counts.get(cornerShop.id)).toEqual({
				transactions: 0,
				splits: 0,
				scheduledTransactions: 0,
				scheduledSplits: 0,
				transactionRules: 2,
				total: 2,
			});
			expect(counts.get(unused.id)).toEqual({
				transactions: 0,
				splits: 0,
				scheduledTransactions: 0,
				scheduledSplits: 0,
				transactionRules: 0,
				total: 0,
			});
		});

		it("only reports payees and references in the requested budget", () => {
			const local = service.findOrCreateByName("budget", "Store");
			const foreign = service.findOrCreateByName("other", "Store");
			addTransaction("tx-local", local.id);
			addTransaction("tx-foreign", foreign.id, { accountId: "acct-other" });
			addSchedule("sched-foreign", foreign.id, { accountId: "acct-other" });

			expect([...service.referenceCounts("budget").keys()]).toEqual([local.id]);
			expect(service.referenceCounts("budget").get(local.id)?.total).toBe(1);
			expect(service.referenceCounts("other").get(foreign.id)).toMatchObject({
				transactions: 1,
				scheduledTransactions: 1,
				total: 2,
			});
			expect(service.referenceCounts("budget", [foreign.id]).size).toBe(0);
		});

		it("reports a payee referenced only by a scheduled-transaction split, and zeros for unreferenced payees", () => {
			const scheduledOnly = service.findOrCreateByName("budget", "Gym");
			const unused = service.findOrCreateByName("budget", "Unused");
			addSchedule("sched-parent", null);
			addScheduleSplit("sched-split", "sched-parent", scheduledOnly.id);

			const counts = service.referenceCounts("budget");

			expect(counts.get(scheduledOnly.id)).toEqual({
				transactions: 0,
				splits: 0,
				scheduledTransactions: 0,
				scheduledSplits: 1,
				transactionRules: 0,
				total: 1,
			});
			expect(counts.get(unused.id)).toEqual({
				transactions: 0,
				splits: 0,
				scheduledTransactions: 0,
				scheduledSplits: 0,
				transactionRules: 0,
				total: 0,
			});
		});

		it("lists the budget's payees with their reference counts and system flag", () => {
			const store = service.findOrCreateByName("budget", "Store");
			const opening = service.findOrCreateByName("budget", "starting balance");
			const unused = service.findOrCreateByName("budget", "Unused");
			service.findOrCreateByName("other", "Foreign");
			addTransaction("tx-store", store.id);
			addTransaction("tx-opening", opening.id);
			addSchedule("sched-parent", null);
			addScheduleSplit("sched-split", "sched-parent", store.id);

			expect(service.listWithReferences("budget")).toEqual([
				{
					...opening,
					isSystem: true,
					references: {
						transactions: 1,
						splits: 0,
						scheduledTransactions: 0,
						scheduledSplits: 0,
						transactionRules: 0,
						total: 1,
					},
				},
				{
					...store,
					isSystem: false,
					references: {
						transactions: 1,
						splits: 0,
						scheduledTransactions: 0,
						scheduledSplits: 1,
						transactionRules: 0,
						total: 2,
					},
				},
				{
					...unused,
					isSystem: false,
					references: {
						transactions: 0,
						splits: 0,
						scheduledTransactions: 0,
						scheduledSplits: 0,
						transactionRules: 0,
						total: 0,
					},
				},
			]);
		});

		it("limits counts to the requested payees", () => {
			const store = service.findOrCreateByName("budget", "Store");
			const landlord = service.findOrCreateByName("budget", "Landlord");
			addTransaction("tx-store", store.id);
			addTransaction("tx-landlord", landlord.id);

			const counts = service.referenceCounts("budget", [store.id, store.id]);

			expect([...counts.keys()]).toEqual([store.id]);
			expect(counts.get(store.id)?.transactions).toBe(1);
			expect(service.referenceCounts("budget", []).size).toBe(0);
		});

		describe("unused payees", () => {
			/** The worked example: only "Old Cafe" is unused. */
			function seedWorkedExample() {
				const opening = service.findOrCreateByName(
					"budget",
					"Starting Balance",
				);
				const gym = service.findOrCreateByName("budget", "Gym");
				const oldCafe = service.findOrCreateByName("budget", "Old Cafe");
				addSchedule("sched-parent", null);
				addScheduleSplit("sched-split", "sched-parent", gym.id);
				return { opening, gym, oldCafe };
			}

			it("selects only payees with no references of any kind, never system payees", () => {
				const { oldCafe } = seedWorkedExample();
				service.findOrCreateByName("other", "Foreign Unused");

				expect(
					service
						.listWithReferences("budget")
						.filter(isUnusedPayee)
						.map(({ name }) => name),
				).toEqual([oldCafe.name]);
			});

			const names = (budgetId = "budget") =>
				service.list(budgetId).map(({ name }) => name);

			it.each(["owner", "editor"] as const)(
				"lets an %s delete the selected unused payees",
				(role) => {
					const { oldCafe } = seedWorkedExample();
					const stale = service.findOrCreateByName("budget", "Stale Diner");

					expect(
						service.bulkAction(
							"budget",
							{ action: "delete", payeeIds: [oldCafe.id, stale.id] },
							role,
						),
					).toEqual({ count: 2 });
					expect(names()).toEqual(["Gym", "Starting Balance"]);
				},
			);

			it("refuses to delete a system payee the client sends, even when unreferenced, and deletes nothing", () => {
				const { opening, oldCafe } = seedWorkedExample();

				expect(() =>
					service.bulkAction(
						"budget",
						{ action: "delete", payeeIds: [oldCafe.id, opening.id] },
						"owner",
					),
				).toThrow(expect.objectContaining({ status: 422 }));
				expect(() => service.delete("budget", opening.id, "owner")).toThrow(
					expect.objectContaining({ status: 422 }),
				);
				expect(names()).toEqual(["Gym", "Old Cafe", "Starting Balance"]);
			});

			it("refuses to delete a payee that is still referenced, keeping its references", () => {
				const { gym, oldCafe } = seedWorkedExample();

				expect(() =>
					service.bulkAction(
						"budget",
						{ action: "delete", payeeIds: [oldCafe.id, gym.id] },
						"owner",
					),
				).toThrow(expect.objectContaining({ status: 409 }));
				expect(() => service.delete("budget", gym.id, "owner")).toThrow(
					expect.objectContaining({ status: 409 }),
				);
				expect(names()).toEqual(["Gym", "Old Cafe", "Starting Balance"]);
				expect(service.referenceCounts("budget").get(gym.id)?.total).toBe(1);
			});

			it("refuses the whole batch when a selected payee gained a reference after selection", () => {
				const { oldCafe } = seedWorkedExample();
				const stale = service.findOrCreateByName("budget", "Stale Diner");
				const selection = service
					.listWithReferences("budget")
					.filter(isUnusedPayee)
					.map(({ id }) => id);
				expect(selection).toEqual([oldCafe.id, stale.id]);

				addTransaction("tx-new", oldCafe.id);

				expect(() =>
					service.bulkAction(
						"budget",
						{ action: "delete", payeeIds: selection },
						"editor",
					),
				).toThrow(expect.objectContaining({ status: 409 }));
				expect(names()).toEqual([
					"Gym",
					"Old Cafe",
					"Stale Diner",
					"Starting Balance",
				]);
				expect(service.referenceCounts("budget").get(oldCafe.id)?.total).toBe(
					1,
				);
			});

			it("refuses another budget's payees and malformed input", () => {
				const { oldCafe } = seedWorkedExample();
				const foreign = service.findOrCreateByName("other", "Foreign");

				for (const action of ["delete", "hide"] as const)
					expect(() =>
						service.bulkAction(
							"budget",
							{ action, payeeIds: [oldCafe.id, foreign.id] },
							"owner",
						),
					).toThrow(expect.objectContaining({ status: 404 }));
				expect(() =>
					service.bulkAction(
						"budget",
						{ action: "delete", payeeIds: [] },
						"owner",
					),
				).toThrow(expect.objectContaining({ status: 400 }));
				expect(() =>
					service.bulkAction(
						"budget",
						{
							action: "hide",
							payeeIds: Array.from({ length: 401 }, (_, i) => `p${i}`),
						},
						"owner",
					),
				).toThrow(expect.objectContaining({ status: 400 }));
				expect(names()).toEqual(["Gym", "Old Cafe", "Starting Balance"]);
				expect(names("other")).toEqual(["Foreign"]);
				expect(service.getById("budget", oldCafe.id).isHidden).toBe(false);
			});

			it.each(["owner", "editor"] as const)(
				"lets an %s hide the selected payees, used or not",
				(role) => {
					const { gym, oldCafe } = seedWorkedExample();

					expect(
						service.bulkAction(
							"budget",
							{ action: "hide", payeeIds: [gym.id, oldCafe.id] },
							role,
						),
					).toEqual({ count: 2 });
					expect(
						service
							.list("budget")
							.map(({ name, isHidden }) => [name, isHidden]),
					).toEqual([
						["Gym", true],
						["Old Cafe", true],
						["Starting Balance", false],
					]);
				},
			);

			it("forbids viewers from bulk hiding or deleting", () => {
				const { oldCafe } = seedWorkedExample();

				for (const action of ["delete", "hide"] as const)
					expect(() =>
						service.bulkAction(
							"budget",
							{ action, payeeIds: [oldCafe.id] },
							"viewer",
						),
					).toThrow(expect.objectContaining({ status: 403 }));
				expect(service.getById("budget", oldCafe.id)).toEqual(oldCafe);
			});

			it("refuses deleting Payees referenced by Transaction Rules (worked example: Costco vs setPayeeName Unused)", () => {
				const costco = service.findOrCreateByName("budget", "Costco");
				const unused = service.findOrCreateByName("budget", "Unused");
				const setPayeeTarget = service.findOrCreateByName(
					"budget",
					"Cafe Target",
				);
				const isNotTarget = service.findOrCreateByName("budget", "Excluded");
				const otherLinePayee = service.findOrCreateByName(
					"budget",
					"Bakery Line",
				);
				const rules = new TransactionRuleService(db);

				// Rule 1: Costco referenced in two slots (IF Payee is Costco + Auto-Split line payeeId = Costco).
				const costcoRule = rules.create(
					"budget",
					{
						name: "Costco wholesale split",
						conditions: [
							{
								field: "payee",
								operator: "is",
								payeeIds: [costco.id],
							},
						],
						actions: {
							classification: {
								type: "autoSplit",
								mode: "percent",
								lines: [
									{
										categoryId: "cat-budget",
										payeeId: costco.id,
										share: { type: "percent", basisPoints: 7000 },
									},
									{
										categoryId: "cat-budget",
										payeeId: otherLinePayee.id,
										share: { type: "percent", basisPoints: 3000 },
									},
								],
							},
						},
					},
					"owner",
				);

				// Rule 2: Unused referenced only dynamically by setPayeeName: "Unused".
				const nameOnlyRule = rules.create(
					"budget",
					{
						name: "Dynamic Unused rename",
						conditions: [
							{
								field: "originalStatement",
								operator: "contains",
								value: "UNUSED",
							},
						],
						actions: { setPayeeName: "Unused" },
					},
					"owner",
				);

				// Rule 3: Exercises payee is_not and setPayeeId slots.
				const setAndExcludeRule = rules.create(
					"budget",
					{
						name: "Rename unless excluded",
						conditions: [
							{
								field: "payee",
								operator: "is_not",
								payeeIds: [isNotTarget.id],
							},
						],
						actions: { setPayeeId: setPayeeTarget.id },
					},
					"owner",
				);

				const counts = service.referenceCounts("budget");
				expect(counts.get(costco.id)).toEqual({
					transactions: 0,
					splits: 0,
					scheduledTransactions: 0,
					scheduledSplits: 0,
					transactionRules: 1,
					total: 1,
				});
				expect(counts.get(unused.id)).toEqual({
					transactions: 0,
					splits: 0,
					scheduledTransactions: 0,
					scheduledSplits: 0,
					transactionRules: 0,
					total: 0,
				});

				// Select Unused picks only "Unused", excluding rule-referenced Payees.
				expect(
					service
						.listWithReferences("budget")
						.filter(isUnusedPayee)
						.map(({ name }) => name),
				).toEqual(["Unused"]);

				// Bulk Delete of ["Costco", "Unused"] fails atomically with 409, deleting neither.
				expect(() =>
					service.bulkAction(
						"budget",
						{ action: "delete", payeeIds: [costco.id, unused.id] },
						"owner",
					),
				).toThrow(
					expect.objectContaining({
						status: 409,
						message: '"Costco" is still used and can\'t be deleted',
					}),
				);
				expect(names()).toEqual([
					"Bakery Line",
					"Cafe Target",
					"Costco",
					"Excluded",
					"Unused",
				]);

				// Single Delete of every rule-referenced slot fails with 409.
				for (const guarded of [
					costco,
					otherLinePayee,
					setPayeeTarget,
					isNotTarget,
				]) {
					expect(() => service.delete("budget", guarded.id, "owner")).toThrow(
						expect.objectContaining({ status: 409 }),
					);
				}

				// Hiding rule-referenced Payees still works and leaves rules untouched.
				expect(
					service.bulkAction(
						"budget",
						{ action: "hide", payeeIds: [costco.id] },
						"owner",
					),
				).toEqual({ count: 1 });
				expect(service.getById("budget", costco.id).isHidden).toBe(true);

				// Single Delete of "Unused" (referenced only by setPayeeName) succeeds, leaving rules untouched.
				service.delete("budget", unused.id, "owner");
				expect(names()).toEqual([
					"Bakery Line",
					"Cafe Target",
					"Costco",
					"Excluded",
				]);
				expect(rules.list("budget")).toEqual([
					costcoRule,
					nameOnlyRule,
					setAndExcludeRule,
				]);
			});

			it("refuses bulk delete when a selected payee gains a Transaction Rule reference before apply", () => {
				const staleA = service.findOrCreateByName("budget", "Stale A");
				const staleB = service.findOrCreateByName("budget", "Stale B");
				const selection = service
					.listWithReferences("budget")
					.filter(isUnusedPayee)
					.map(({ id }) => id);
				expect(selection).toEqual([staleA.id, staleB.id]);

				const rule = new TransactionRuleService(db).create(
					"budget",
					{
						name: "New rule referencing Stale B",
						conditions: [
							{
								field: "originalStatement",
								operator: "contains",
								value: "STALE",
							},
						],
						actions: { setPayeeId: staleB.id },
					},
					"editor",
				);

				expect(() =>
					service.bulkAction(
						"budget",
						{ action: "delete", payeeIds: selection },
						"editor",
					),
				).toThrow(expect.objectContaining({ status: 409 }));
				expect(names()).toEqual(["Stale A", "Stale B"]);
				expect(new TransactionRuleService(db).list("budget")).toEqual([rule]);
			});
		});
	});

	describe("rename", () => {
		const SYSTEM_PAYEES = [
			"Starting Balance",
			"Reconciliation Balance Adjustment",
		];

		it("renames in place so existing ledger rows and schedules show the new name", () => {
			const accountId = new AccountService(db).create("budget", {
				name: "Checking",
				type: "checking",
			}).id;
			const ledger = new TransactionService(db);
			const schedules = new ScheduledTransactionService(db);
			const entry = ledger.create("budget", {
				accountId,
				date: "2026-01-05",
				amount: -1200,
				payeeName: "Amzn Mktp",
			});
			const schedule = schedules.create("budget", {
				accountId,
				amount: -1200,
				frequency: "monthly",
				nextDate: "2026-02-05",
				payeeId: entry.payeeId,
			});

			const renamed = service.update(
				"budget",
				entry.payeeId as string,
				{ name: "Amazon" },
				"editor",
			);

			expect(renamed).toMatchObject({ id: entry.payeeId, name: "Amazon" });
			expect(ledger.getById("budget", entry.id).payeeName).toBe("Amazon");
			expect(
				schedules.list("budget").find(({ id }) => id === schedule.id)
					?.payeeName,
			).toBe("Amazon");
		});

		it("allows changing only the capitalization of a payee's own name", () => {
			const store = service.findOrCreateByName("budget", "corner store");

			expect(
				service.update("budget", store.id, { name: "Corner Store" }, "editor")
					.name,
			).toBe("Corner Store");
		});

		it("rejects a rename that collides case-insensitively with another payee and changes nothing", () => {
			const store = service.findOrCreateByName("budget", "Store");
			const market = service.findOrCreateByName("budget", "Market");
			service.findOrCreateByName("other", "Bakery");

			expect(() =>
				service.update("budget", market.id, { name: " STORE " }, "editor"),
			).toThrow(expect.objectContaining({ status: 409 }));
			expect(() =>
				service.update(
					"budget",
					market.id,
					{ name: "store", autoCategoryId: "cat-budget" },
					"editor",
				),
			).toThrow(expect.objectContaining({ status: 409 }));
			expect(service.list("budget")).toEqual([market, store]);
			expect(
				service.update("budget", market.id, { name: "Bakery" }, "editor").name,
			).toBe("Bakery");
		});

		it.each(SYSTEM_PAYEES)(
			"refuses to rename the %s system payee",
			(systemName) => {
				const system = service.findOrCreateByName("budget", systemName);

				expect(() =>
					service.update("budget", system.id, { name: "Opening" }, "owner"),
				).toThrow(expect.objectContaining({ status: 422 }));
				expect(service.getById("budget", system.id)).toEqual(system);
			},
		);

		it.each(SYSTEM_PAYEES)(
			"refuses to rename another payee to the reserved %s name while it doesn't exist yet",
			(systemName) => {
				const store = service.findOrCreateByName("budget", "Store");

				expect(() =>
					service.update(
						"budget",
						store.id,
						{ name: systemName.toUpperCase() },
						"editor",
					),
				).toThrow(expect.objectContaining({ status: 422 }));
				expect(service.getById("budget", store.id)).toEqual(store);
			},
		);

		it.each(SYSTEM_PAYEES)(
			"reports a rename to the existing %s system payee as a name collision to merge into",
			(systemName) => {
				const store = service.findOrCreateByName("budget", "Store");
				const system = service.findOrCreateByName("budget", systemName);

				expect(() =>
					service.update(
						"budget",
						store.id,
						{ name: systemName.toLowerCase() },
						"editor",
					),
				).toThrow(
					expect.objectContaining({
						status: 409,
						details: {
							code: "payee_name_collision",
							existingPayee: { id: system.id, name: systemName },
						},
					}),
				);
				expect(service.getById("budget", store.id)).toEqual(store);
			},
		);

		it("still lets editors set the auto category of a system payee", () => {
			const system = service.findOrCreateByName("budget", "Starting Balance");

			expect(
				service.update(
					"budget",
					system.id,
					{ name: "Starting Balance", autoCategoryId: "cat-budget" },
					"editor",
				),
			).toMatchObject({
				name: "Starting Balance",
				autoCategoryId: "cat-budget",
			});
		});
	});

	describe("auto-categorization mode", () => {
		it("fixes the category with Always and keeps it when switching Off or back to Auto-learn", () => {
			const store = service.findOrCreateByName("budget", "Store");

			expect(
				service.update(
					"budget",
					store.id,
					{ autoCategoryMode: "always", autoCategoryId: "cat-budget" },
					"editor",
				),
			).toMatchObject({
				autoCategoryMode: "always",
				autoCategoryId: "cat-budget",
			});
			expect(
				service.update(
					"budget",
					store.id,
					{ autoCategoryMode: "off" },
					"owner",
				),
			).toMatchObject({
				autoCategoryMode: "off",
				autoCategoryId: "cat-budget",
			});
			expect(
				service.update(
					"budget",
					store.id,
					{ autoCategoryMode: "auto_learn" },
					"editor",
				),
			).toMatchObject({
				autoCategoryMode: "auto_learn",
				autoCategoryId: "cat-budget",
			});
		});

		it("rejects Always without a category, judged on the payee after the change", () => {
			const store = service.findOrCreateByName("budget", "Store");

			expect(() =>
				service.update(
					"budget",
					store.id,
					{ autoCategoryMode: "always" },
					"editor",
				),
			).toThrow(expect.objectContaining({ status: 422 }));
			service.update(
				"budget",
				store.id,
				{ autoCategoryMode: "always", autoCategoryId: "cat-budget" },
				"editor",
			);
			expect(() =>
				service.update("budget", store.id, { autoCategoryId: null }, "editor"),
			).toThrow(expect.objectContaining({ status: 422 }));
			expect(() =>
				service.update(
					"budget",
					store.id,
					{ autoCategoryMode: "always", autoCategoryId: null },
					"editor",
				),
			).toThrow(expect.objectContaining({ status: 422 }));
			expect(service.getById("budget", store.id)).toMatchObject({
				autoCategoryMode: "always",
				autoCategoryId: "cat-budget",
			});
		});

		it("rejects an unknown mode, another budget's category, and viewers", () => {
			const store = service.findOrCreateByName("budget", "Store");

			expect(() =>
				service.update(
					"budget",
					store.id,
					// @ts-expect-error -- exercising runtime validation
					{ autoCategoryMode: "sometimes" },
					"editor",
				),
			).toThrow(expect.objectContaining({ status: 400 }));
			expect(() =>
				service.update(
					"budget",
					store.id,
					{ autoCategoryMode: "always", autoCategoryId: "cat-other" },
					"editor",
				),
			).toThrow(expect.objectContaining({ status: 404 }));
			expect(() =>
				service.update(
					"budget",
					store.id,
					{ autoCategoryMode: "off" },
					"viewer",
				),
			).toThrow(expect.objectContaining({ status: 403 }));
			expect(service.getById("budget", store.id)).toEqual(store);
		});
	});

	describe("roles", () => {
		it("forbids viewers from creating, renaming or deleting payees", () => {
			const store = service.findOrCreateByName("budget", "Store");

			expect(() => service.create("budget", { name: "New" }, "viewer")).toThrow(
				expect.objectContaining({ status: 403 }),
			);
			expect(() =>
				service.update("budget", store.id, { name: "Renamed" }, "viewer"),
			).toThrow(expect.objectContaining({ status: 403 }));
			expect(() => service.delete("budget", store.id, "viewer")).toThrow(
				expect.objectContaining({ status: 403 }),
			);
			expect(service.list("budget")).toEqual([store]);
		});
	});

	describe("hide from autocomplete", () => {
		it.each([
			["owner", "Store"],
			["editor", "Store"],
			["editor", "Starting Balance"],
		] as const)("lets an %s hide and unhide %s", (role, name) => {
			const target = service.findOrCreateByName("budget", name);
			expect(target.isHidden).toBe(false);

			expect(
				service.update("budget", target.id, { isHidden: true }, role),
			).toEqual({ ...target, isHidden: true });
			expect(service.getById("budget", target.id).isHidden).toBe(true);

			service.update("budget", target.id, { isHidden: false }, role);
			expect(service.getById("budget", target.id)).toEqual(target);
		});

		it("forbids viewers from hiding a payee", () => {
			const store = service.findOrCreateByName("budget", "Store");

			expect(() =>
				service.update("budget", store.id, { isHidden: true }, "viewer"),
			).toThrow(expect.objectContaining({ status: 403 }));
			expect(service.getById("budget", store.id).isHidden).toBe(false);
		});

		it("reuses a hidden payee for its exact name in any case and keeps it hidden", () => {
			const store = service.findOrCreateByName("budget", "Corner Store");
			const hidden = service.update(
				"budget",
				store.id,
				{ isHidden: true },
				"editor",
			);
			const accountId = new AccountService(db).create("budget", {
				name: "Checking",
				type: "checking",
			}).id;

			expect(service.findOrCreateByName("budget", " corner STORE ")).toEqual(
				hidden,
			);
			const entry = new TransactionService(db).create("budget", {
				accountId,
				date: "2026-01-05",
				amount: -500,
				payeeName: "CORNER STORE",
			});

			expect(entry).toMatchObject({
				payeeId: store.id,
				payeeName: "Corner Store",
			});
			expect(service.list("budget")).toEqual([hidden]);
		});
	});
});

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
import { PayeeService } from "@/lib/services/payee-service";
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

	it("validates category ownership when learning directly and does not overwrite learned categories", () => {
		const saved = service.findOrCreateByName("budget", "Store");
		const learnForeign = () =>
			service.learnCategory("budget", saved.id, "cat-other");
		expect(learnForeign).toThrow(expect.objectContaining({ status: 404 }));
		expect(service.getById("budget", saved.id)).toEqual(saved);
		service.learnCategory("budget", saved.id, "cat-budget");
		db.insert(category)
			.values({ id: "second", groupId: "group-budget", name: "Second" })
			.run();
		service.learnCategory("budget", saved.id, "second");
		expect(learnForeign).toThrow(expect.objectContaining({ status: 404 }));
		expect(service.getById("budget", saved.id).autoCategoryId).toBe(
			"cat-budget",
		);
	});

	it("verifies payee and category ownership before updates or deletes", () => {
		const saved = service.findOrCreateByName("budget", "Store");
		expect(() =>
			service.findOrCreateByName("budget", "Another", "cat-other"),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() =>
			service.update("budget", saved.id, { autoCategoryId: "cat-other" }),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() => service.update("other", saved.id, { name: "Wrong" })).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(() => service.delete("other", saved.id)).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(service.getById("budget", saved.id)).toEqual(saved);
		expect(
			service.update("budget", saved.id, {
				name: " New ",
				autoCategoryId: "cat-budget",
			}),
		).toMatchObject({ name: "New", autoCategoryId: "cat-budget" });
		expect(
			service.update("budget", saved.id, { autoCategoryId: null })
				.autoCategoryId,
		).toBeNull();
		service.delete("budget", saved.id);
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
				total: 5,
			});
			expect(counts.get(landlord.id)).toEqual({
				transactions: 1,
				splits: 1,
				scheduledTransactions: 3,
				scheduledSplits: 0,
				total: 5,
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
				total: 1,
			});
			expect(counts.get(unused.id)).toEqual({
				transactions: 0,
				splits: 0,
				scheduledTransactions: 0,
				scheduledSplits: 0,
				total: 0,
			});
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
	});
});

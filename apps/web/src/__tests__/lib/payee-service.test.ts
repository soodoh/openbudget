import { beforeEach, describe, expect, it } from "vitest";
import { budget, category, categoryGroup, payee, user } from "@/db/schema";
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
});

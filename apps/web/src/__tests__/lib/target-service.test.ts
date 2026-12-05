import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { UpsertTargetInput } from "@/lib/contracts/planning";
import { TargetService } from "@/lib/services/target-service";
import { createTestDb } from "../test-utils";

describe("TargetService", () => {
	let db: ReturnType<typeof createTestDb>;
	let service: TargetService;
	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({
				id: "u",
				name: "User",
				email: "u@example.com",
				emailVerified: false,
			})
			.run();
		db.insert(schema.budget)
			.values([
				{ id: "b", name: "Budget", createdBy: "u" },
				{ id: "other", name: "Other", createdBy: "u" },
			])
			.run();
		db.insert(schema.categoryGroup)
			.values({ id: "g", budgetId: "b", name: "Group" })
			.run();
		db.insert(schema.category)
			.values({ id: "c", groupId: "g", name: "Category" })
			.run();
		service = new TargetService(db);
	});
	it("upserts and deletes within the budget", () => {
		const first = service.upsert("b", "c", { type: "balance", amount: 100 });
		expect(service.upsert("b", "c", { type: "balance", amount: 200 })).toEqual({
			...first,
			amount: 200,
		});
		expect(service.list("other")).toEqual([]);
		expect(() =>
			service.upsert("other", "c", { type: "balance", amount: 300 }),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() => service.delete("other", "c")).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(service.list("b")).toEqual([{ ...first, amount: 200 }]);
		service.delete("b", "c");
		expect(service.list("b")).toEqual([]);
	});
	it.each([
		{ type: "unknown" },
		{ amount: -1 },
		{ amount: Number.MAX_SAFE_INTEGER + 1 },
		{ targetDate: "2025-02-29" },
		{ monthlyContribution: 0.5 },
	])("rejects invalid input %o", (patch) => {
		const input = {
			type: "balance",
			amount: 100,
			...patch,
		} as UpsertTargetInput;
		expect(() => service.upsert("b", "c", input)).toThrow(
			expect.objectContaining({ status: 400 }),
		);
		expect(service.list("b")).toEqual([]);
	});
	it("clears targetDate and monthlyContribution to null", () => {
		const first = service.upsert("b", "c", {
			type: "debt_payoff",
			amount: 500,
			targetDate: "2028-02-29",
			monthlyContribution: 100,
		});
		expect(first).toMatchObject({
			targetDate: "2028-02-29",
			monthlyContribution: 100,
		});
		const cleared = { ...first, targetDate: null, monthlyContribution: null };
		expect(service.upsert("b", "c", cleared)).toEqual(cleared);
		expect(service.list("b")).toEqual([cleared]);
	});
	it("rejects upsert and delete with 422 on Forecast Mode budgets", () => {
		db.insert(schema.budget)
			.values({ id: "f", name: "Forecast", mode: "forecast", createdBy: "u" })
			.run();
		db.insert(schema.categoryGroup)
			.values({ id: "fg", budgetId: "f", name: "Bills", kind: "expense" })
			.run();
		db.insert(schema.category)
			.values({ id: "fc", groupId: "fg", name: "Rent" })
			.run();
		expect(() =>
			service.upsert("f", "fc", { type: "monthly_funding", amount: 150000 }),
		).toThrow(expect.objectContaining({ status: 422 }));
		expect(() => service.delete("f", "fc")).toThrow(
			expect.objectContaining({ status: 422 }),
		);
		expect(service.list("f")).toEqual([]);
	});
});

import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import { MemberService } from "@/lib/services/member-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { createTestDb } from "../test-utils";

describe("MemberService", () => {
	let db: ReturnType<typeof createTestDb>;
	let service: MemberService;
	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values([
				{
					id: "u",
					name: "Owner",
					email: "owner@example.com",
					emailVerified: false,
				},
				{
					id: "v",
					name: "Other",
					email: "OtHeR@Example.com",
					emailVerified: false,
				},
			])
			.run();
		db.insert(schema.budget)
			.values([
				{ id: "b", name: "Budget", createdBy: "u" },
				{ id: "other", name: "Other", createdBy: "u" },
			])
			.run();
		db.insert(schema.budgetMember)
			.values({ id: "m", budgetId: "b", userId: "u", role: "owner" })
			.run();
		service = new MemberService(db);
	});
	it("protects the last owner from deletion and demotion", () => {
		expect(() => service.remove("b", "m")).toThrow(
			expect.objectContaining({ status: 409 }),
		);
		expect(() => service.updateRole("b", "m", "viewer")).toThrow(
			expect.objectContaining({ status: 409 }),
		);
		const member = service.addByEmail("b", {
			email: "other@example.com",
			role: "owner",
		});
		service.updateRole("b", "m", "viewer");
		expect(service.list("b")).toContainEqual(
			expect.objectContaining({ id: "m", role: "viewer" }),
		);
		service.remove("b", "m");
		expect(service.list("b")).toEqual([member]);
	});
	it("isolates membership lookups, role changes, and removals across budgets", () => {
		expect(() => service.remove("other", "m")).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(() => service.updateRole("other", "m", "editor")).toThrow(
			expect.objectContaining({ status: 404 }),
		);
		expect(service.list("other")).toEqual([]);
		expect(service.list("b")).toEqual([
			expect.objectContaining({ id: "m", role: "owner" }),
		]);
	});
	it("normalizes padded, mixed-case email and rejects duplicate membership", () => {
		expect(
			service.addByEmail("b", {
				email: "  OTHER@example.COM \n",
				role: "viewer",
			}),
		).toMatchObject({
			userId: "v",
			email: "OtHeR@Example.com",
			role: "viewer",
		});
		expect(() =>
			service.addByEmail("b", { email: "other@example.com", role: "editor" }),
		).toThrow(expect.objectContaining({ status: 409 }));
	});
	it("rejects unknown users, invalid email inputs and invalid roles", () => {
		expect(() =>
			service.addByEmail("b", { email: "missing@example.com", role: "viewer" }),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() =>
			service.addByEmail("b", { email: " \t ", role: "viewer" }),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(() =>
			service.addByEmail("b", {
				email: 7 as unknown as string,
				role: "viewer",
			}),
		).toThrow(expect.objectContaining({ status: 400 }));
		const invalidRole = "admin" as BudgetRole;
		expect(() =>
			service.addByEmail("b", {
				email: "other@example.com",
				role: invalidRole,
			}),
		).toThrow(expect.objectContaining({ status: 400 }));
		expect(() => service.updateRole("b", "m", invalidRole)).toThrow(
			expect.objectContaining({ status: 400 }),
		);
	});
	it("flags the Transaction Rules that name a removed member as Reviewer or Member Attribution", () => {
		const editor = service.addByEmail("b", {
			email: "other@example.com",
			role: "editor",
		});
		const rules = new TransactionRuleService(db);
		const reviewRule = rules.create(
			"b",
			{
				name: "Other reviews gifts",
				conditions: [{ field: "memo", operator: "contains", value: "gift" }],
				actions: {
					setReviewStatus: { status: "needs_review", reviewerId: "v" },
				},
			},
			"owner",
		);
		const ownerRule = rules.create(
			"b",
			{
				name: "Owner reviews rent",
				conditions: [{ field: "memo", operator: "contains", value: "rent" }],
				actions: {
					setReviewStatus: { status: "needs_review", reviewerId: "u" },
				},
			},
			"owner",
		);
		db.insert(schema.transactionRule)
			.values({
				id: "attributed",
				budgetId: "b",
				name: "Other's card",
				priority: 2,
				conditions: [
					{
						field: "memberAttribution",
						enabled: true,
						operator: "is",
						userIds: ["v"],
					},
				],
				actions: {
					classification: { type: "unchanged" },
					addTagIds: [],
					removeTagIds: [],
				},
			})
			.run();

		service.remove("b", editor.id);

		const byId = new Map(rules.list("b").map((rule) => [rule.id, rule]));
		for (const id of [reviewRule.id, "attributed"]) {
			expect(byId.get(id)).toMatchObject({
				hasWarning: true,
				warningMessage: 'Member "Other" was removed from this Budget.',
			});
		}
		expect(byId.get(ownerRule.id)).toMatchObject({
			hasWarning: false,
			warningMessage: null,
		});
	});
});

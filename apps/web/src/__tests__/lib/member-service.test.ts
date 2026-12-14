import { eq } from "drizzle-orm";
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
		expect(byId.get(reviewRule.id)).toMatchObject({
			hasWarning: true,
			warningMessage: 'Member "Other" was removed from this Budget.',
		});
		expect(byId.get("attributed")).toMatchObject({
			hasWarning: true,
			enabled: false,
			warningMessage:
				'Member "Other" was removed from this Budget. The rule is off because its criteria named this member.',
		});
		expect(byId.get(ownerRule.id)).toMatchObject({
			hasWarning: false,
			warningMessage: null,
		});
	});

	describe("membership lifecycle", () => {
		const emptyActions = () => ({
			classification: { type: "unchanged" as const },
			addTagIds: [],
			removeTagIds: [],
		});

		/** An Owner ("u") plus an Editor ("v") with attributed rows and rules. */
		function seedShared(role: BudgetRole = "editor") {
			const member = service.addByEmail("b", {
				email: "other@example.com",
				role,
			});
			db.insert(schema.financialAccount)
				.values({
					id: "acct",
					budgetId: "b",
					name: "Joint",
					type: "checking",
					attributedUserId: "v",
				})
				.run();
			db.insert(schema.transaction)
				.values([
					{
						id: "t1",
						accountId: "acct",
						date: "2026-01-01",
						amount: -500,
						reviewStatus: "needs_review",
						reviewerId: "v",
						attributedUserId: "v",
					},
					{
						id: "t2",
						accountId: "acct",
						date: "2026-01-02",
						amount: -700,
						reviewStatus: "needs_review",
						reviewerId: "u",
						attributedUserId: "u",
					},
				])
				.run();
			db.insert(schema.transactionSplit)
				.values({
					id: "s1",
					transactionId: "t1",
					amount: -500,
					attributedUserId: "v",
				})
				.run();
			db.insert(schema.transactionRule)
				.values([
					{
						id: "review-rule",
						budgetId: "b",
						name: "Other reviews gifts",
						priority: 1,
						conditions: [],
						actions: {
							...emptyActions(),
							setReviewStatus: { status: "needs_review", reviewerId: "v" },
						},
					},
					{
						id: "attr-rule",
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
							...emptyActions(),
							setMemberAttribution: { userId: "v" },
						},
					},
				])
				.run();
			return member;
		}

		const row = (table: "t1" | "t2") =>
			db
				.select()
				.from(schema.transaction)
				.where(eq(schema.transaction.id, table))
				.get();
		const rule = (id: string) =>
			db
				.select()
				.from(schema.transactionRule)
				.where(eq(schema.transactionRule.id, id))
				.get();

		it("reverts Reviewer and Member Attribution when a member is removed", () => {
			const member = seedShared();
			service.remove("b", member.id);

			expect(row("t1")).toMatchObject({
				reviewerId: null,
				attributedUserId: null,
				reviewStatus: "needs_review",
			});
			expect(row("t2")).toMatchObject({
				reviewerId: "u",
				attributedUserId: "u",
			});
			expect(
				db.select().from(schema.financialAccount).get()?.attributedUserId,
			).toBeNull();
			expect(
				db.select().from(schema.transactionSplit).get()?.attributedUserId,
			).toBeNull();
		});

		it("falls rules back to Anyone and Shared with a warning when a member is removed", () => {
			const member = seedShared();
			service.remove("b", member.id);

			expect(rule("review-rule")?.actions.setReviewStatus).toEqual({
				status: "needs_review",
				reviewerId: null,
			});
			expect(rule("review-rule")).toMatchObject({ hasWarning: true });
			expect(rule("attr-rule")?.actions.setMemberAttribution).toEqual({
				userId: null,
			});
			// The criterion that named only the removed member is gone, so the rule
			// is switched off rather than left matching every transaction.
			expect(rule("attr-rule")).toMatchObject({
				enabled: false,
				hasWarning: true,
			});
			expect(rule("attr-rule")?.conditions).toEqual([]);
			expect(rule("attr-rule")?.warningMessage).toContain("Other");
		});

		it("leaves Recent Moves history naming the departed member", () => {
			const member = seedShared();
			db.insert(schema.budgetMoveLog)
				.values({
					id: "log",
					budgetId: "b",
					month: "2026-01",
					batchId: "batch",
					kind: "move",
					amount: 100,
					actorUserId: "v",
					actorNameSnapshot: "Other",
					createdAt: new Date(),
				})
				.run();
			service.remove("b", member.id);
			expect(db.select().from(schema.budgetMoveLog).get()).toMatchObject({
				actorUserId: "v",
				actorNameSnapshot: "Other",
			});
		});

		it("keeps Member Attribution but clears Reviewer assignments on demotion to Viewer", () => {
			seedShared();
			const memberId =
				service.list("b").find((m) => m.userId === "v")?.id ?? "";
			service.updateRole("b", memberId, "viewer");

			expect(row("t1")).toMatchObject({
				reviewerId: null,
				attributedUserId: "v",
				reviewStatus: "needs_review",
			});
			expect(
				db.select().from(schema.financialAccount).get()?.attributedUserId,
			).toBe("v");
			expect(rule("review-rule")?.actions.setReviewStatus).toEqual({
				status: "needs_review",
				reviewerId: null,
			});
			expect(rule("review-rule")).toMatchObject({ hasWarning: true });
			expect(rule("review-rule")?.warningMessage).toContain("Viewer");
			// Attribution is untouched, so the attribution rule stays as written.
			expect(rule("attr-rule")).toMatchObject({
				enabled: true,
				hasWarning: false,
			});
			expect(rule("attr-rule")?.actions.setMemberAttribution).toEqual({
				userId: "v",
			});
		});

		it("keeps the Reviewer on rows already marked Reviewed when the member is demoted or removed", () => {
			seedShared();
			db.insert(schema.transaction)
				.values({
					id: "t3",
					accountId: "acct",
					date: "2026-01-03",
					amount: -900,
					reviewStatus: "reviewed",
					reviewerId: "v",
				})
				.run();
			const memberId =
				service.list("b").find((m) => m.userId === "v")?.id ?? "";

			service.updateRole("b", memberId, "viewer");
			expect(
				db
					.select({ reviewerId: schema.transaction.reviewerId })
					.from(schema.transaction)
					.where(eq(schema.transaction.id, "t3"))
					.get(),
			).toEqual({ reviewerId: "v" });
			expect(row("t1")?.reviewerId).toBeNull();

			service.remove("b", memberId);
			expect(
				db
					.select({ reviewerId: schema.transaction.reviewerId })
					.from(schema.transaction)
					.where(eq(schema.transaction.id, "t3"))
					.get(),
			).toEqual({ reviewerId: "v" });
		});

		it("does not touch assignments when a member changes between Owner and Editor", () => {
			seedShared();
			const memberId =
				service.list("b").find((m) => m.userId === "v")?.id ?? "";
			service.updateRole("b", memberId, "owner");
			expect(row("t1")).toMatchObject({
				reviewerId: "v",
				attributedUserId: "v",
			});
		});

		it("lets a non-sole-Owner member leave and cleans up after them", () => {
			seedShared();
			service.leave("b", "v");
			expect(service.list("b").map((m) => m.userId)).toEqual(["u"]);
			expect(row("t1")).toMatchObject({
				reviewerId: null,
				attributedUserId: null,
			});
			expect(rule("review-rule")).toMatchObject({ hasWarning: true });
		});

		it("lets a co-Owner leave but never the sole Owner", () => {
			seedShared("owner");
			expect(() => service.leave("b", "u")).not.toThrow();
			expect(() => service.leave("b", "v")).toThrow(
				expect.objectContaining({ status: 409 }),
			);
			expect(service.list("b").map((m) => m.userId)).toEqual(["v"]);
		});

		it("404s a leave by someone who is not a member of the Budget", () => {
			expect(() => service.leave("b", "v")).toThrow(
				expect.objectContaining({ status: 404 }),
			);
		});

		it("transfers ownership atomically, demoting the old Owner to Editor", () => {
			seedShared("viewer");
			service.transferOwnership("b", "u", { targetUserId: "v" });
			const roles = Object.fromEntries(
				service.list("b").map((m) => [m.userId, m.role]),
			);
			expect(roles).toEqual({ u: "editor", v: "owner" });
			// A promoted Viewer who held Reviewer assignments keeps their data.
			expect(row("t1")).toMatchObject({ attributedUserId: "v" });
		});

		it("can keep the old Owner as a co-Owner", () => {
			seedShared();
			service.transferOwnership("b", "u", {
				targetUserId: "v",
				keepCoOwner: true,
			});
			const roles = Object.fromEntries(
				service.list("b").map((m) => [m.userId, m.role]),
			);
			expect(roles).toEqual({ u: "owner", v: "owner" });
		});

		it("rejects an invalid transfer without changing any role", () => {
			seedShared();
			expect(() =>
				service.transferOwnership("b", "u", { targetUserId: "u" }),
			).toThrow(expect.objectContaining({ status: 400 }));
			expect(() =>
				service.transferOwnership("b", "u", { targetUserId: "ghost" }),
			).toThrow(expect.objectContaining({ status: 404 }));
			expect(() =>
				service.transferOwnership("b", "v", { targetUserId: "u" }),
			).toThrow(expect.objectContaining({ status: 403 }));
			expect(
				Object.fromEntries(service.list("b").map((m) => [m.userId, m.role])),
			).toEqual({ u: "owner", v: "editor" });
		});

		it("always leaves at least one Owner", () => {
			seedShared();
			service.transferOwnership("b", "u", { targetUserId: "v" });
			service.leave("b", "u");
			expect(service.list("b").map((m) => m.role)).toEqual(["owner"]);
			expect(() => service.leave("b", "v")).toThrow(
				expect.objectContaining({ status: 409 }),
			);
		});
	});
});

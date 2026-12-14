import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { AccountService } from "@/lib/services/account-service";
import { BudgetService } from "@/lib/services/budget-service";
import { MemberService } from "@/lib/services/member-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { createTestDb } from "../test-utils";

/**
 * Fresh Start carries members, their roles and open accounts' Member
 * Attribution by default. The opt-out starts every account Shared and turns
 * off the rules that named an attribution.
 */
describe("Fresh Start members and Member Attribution", () => {
	let db: ReturnType<typeof createTestDb>;
	let budgets: BudgetService;
	let accounts: AccountService;
	let rules: TransactionRuleService;
	let sourceId: string;
	let boCard: string;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values(
				["ana", "bo", "cy", "vi"].map((id) => ({
					id,
					name: id,
					email: `${id}@example.com`,
				})),
			)
			.run();
		budgets = new BudgetService(db);
		accounts = new AccountService(db);
		rules = new TransactionRuleService(db);
		sourceId = budgets.create("ana", {
			name: "Household",
			mode: "zero_based",
		}).id;
		const members = new MemberService(db);
		members.addByEmail(sourceId, { email: "bo@example.com", role: "owner" });
		members.addByEmail(sourceId, { email: "cy@example.com", role: "editor" });
		members.addByEmail(sourceId, { email: "vi@example.com", role: "viewer" });
		accounts.create(sourceId, { name: "Joint", type: "checking" });
		boCard = accounts.create(sourceId, {
			name: "Bo's card",
			type: "checking",
			attributedUserId: "bo",
		}).id;
		db.update(schema.budget)
			.set({
				showAttributionOnSolo: true,
				autoFlagImported: false,
				autoAssignReviewerFromAttribution: true,
			})
			.where(eq(schema.budget.id, sourceId))
			.run();
	});

	const membersOf = (budgetId: string) =>
		Object.fromEntries(
			new MemberService(db).list(budgetId).map((m) => [m.userId, m.role]),
		);
	const attributionOf = (budgetId: string) =>
		Object.fromEntries(
			accounts.list(budgetId).map((a) => [a.name, a.attributedUserId]),
		);
	const start = (resetMemberAttribution?: boolean) =>
		budgets.freshStart("ana", sourceId, {
			name: "Fresh",
			month: "2026-02",
			resetMemberAttribution,
		});

	it("carries every member and role into the new Budget by default", () => {
		const fresh = start();
		expect(membersOf(fresh.id)).toEqual({
			ana: "owner",
			bo: "owner",
			cy: "editor",
			vi: "viewer",
		});
		// The source Budget is untouched.
		expect(membersOf(sourceId)).toEqual(membersOf(fresh.id));
	});

	it("carries open accounts' Member Attribution by default", () => {
		db.insert(schema.transaction)
			.values({
				id: "bo-tx",
				accountId: boCard,
				date: "2026-01-10",
				amount: -4500,
				cleared: true,
				reviewStatus: "reviewed",
				attributedUserId: "bo",
			})
			.run();
		const fresh = start();
		expect(attributionOf(fresh.id)).toEqual({ Joint: null, "Bo's card": "bo" });
		const clonedBoCard = accounts
			.list(fresh.id)
			.find((a) => a.name === "Bo's card");
		const opening = db
			.select()
			.from(schema.transaction)
			.where(eq(schema.transaction.accountId, clonedBoCard?.id ?? ""))
			.get();
		expect(opening).toMatchObject({
			entryKind: "opening",
			amount: -4500,
			attributedUserId: "bo",
		});
	});

	it("carries the Review Queue and attribution preferences", () => {
		const fresh = start();
		expect(fresh).toMatchObject({
			showAttributionOnSolo: true,
			autoFlagImported: false,
			autoFlagScheduled: true,
			autoAssignReviewerFromAttribution: true,
		});
	});

	it("does not carry the attribution of a closed account", () => {
		accounts.update(sourceId, boCard, { closed: true });
		expect(attributionOf(start().id)).toEqual({ Joint: null });
	});

	it("resets accounts to Shared with the opt-out but still carries members", () => {
		const fresh = start(true);
		expect(attributionOf(fresh.id)).toEqual({ Joint: null, "Bo's card": null });
		expect(Object.keys(membersOf(fresh.id)).sort()).toEqual([
			"ana",
			"bo",
			"cy",
			"vi",
		]);
		// The source keeps its attribution.
		expect(attributionOf(sourceId)["Bo's card"]).toBe("bo");
	});

	function ruleNamed(budgetId: string, name: string) {
		return rules.list(budgetId).find((rule) => rule.name === name);
	}

	function createRules() {
		const payeeCondition = {
			field: "memo" as const,
			operator: "contains" as const,
			value: "x",
		};
		rules.create(
			sourceId,
			{
				name: "Bo's rows",
				conditions: [
					{ field: "memberAttribution", operator: "is", userIds: ["bo"] },
				],
				actions: {
					classification: { type: "unchanged" },
					addTagIds: [],
					removeTagIds: [],
				},
			},
			"owner",
		);
		rules.create(
			sourceId,
			{
				name: "Cy reviews",
				conditions: [payeeCondition],
				actions: {
					classification: { type: "unchanged" },
					addTagIds: [],
					removeTagIds: [],
					setReviewStatus: { status: "needs_review", reviewerId: "cy" },
				},
			},
			"owner",
		);
		rules.create(
			sourceId,
			{
				name: "Viewer reviews",
				conditions: [payeeCondition],
				actions: {
					classification: { type: "unchanged" },
					addTagIds: [],
					removeTagIds: [],
					setMemberAttribution: { userId: "vi" },
				},
			},
			"owner",
		);
	}

	it("keeps rules naming carried members working", () => {
		createRules();
		const fresh = start();
		expect(ruleNamed(fresh.id, "Bo's rows")).toMatchObject({
			enabled: true,
			hasWarning: false,
			conditions: [expect.objectContaining({ userIds: ["bo"] })],
		});
		expect(ruleNamed(fresh.id, "Cy reviews")?.actions.setReviewStatus).toEqual({
			status: "needs_review",
			reviewerId: "cy",
		});
		expect(
			ruleNamed(fresh.id, "Viewer reviews")?.actions.setMemberAttribution,
		).toEqual({ userId: "vi" });
	});

	it("turns off a rule whose attribution criterion is reset, and only warns on one that sets it", () => {
		createRules();
		const fresh = start(true);
		const bo = ruleNamed(fresh.id, "Bo's rows");
		expect(bo).toMatchObject({ enabled: false, hasWarning: true });
		expect(bo?.warningMessage).toContain("Member Attribution");
		const viewer = ruleNamed(fresh.id, "Viewer reviews");
		// A reset action cannot widen the rule, so it keeps running with a warning.
		expect(viewer).toMatchObject({ enabled: true, hasWarning: true });
		expect(viewer?.warningMessage).toBe(
			'Reset to Shared by Fresh Start: Member Attribution "vi".',
		);
		expect(viewer?.actions.setMemberAttribution).toEqual({ userId: null });
		// Reviewer references are untouched by the opt-out.
		expect(ruleNamed(fresh.id, "Cy reviews")).toMatchObject({
			enabled: true,
			hasWarning: false,
		});
	});
});

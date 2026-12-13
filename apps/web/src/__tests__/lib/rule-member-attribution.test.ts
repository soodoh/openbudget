import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { AccountService } from "@/lib/services/account-service";
import { PayeeService } from "@/lib/services/payee-service";
import { ingestPostedRows } from "@/lib/services/posted-row-ingestion";
import { TransactionRuleApplyService } from "@/lib/services/transaction-rule-apply-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

describe("Transaction Rules and Member Attribution", () => {
	let db: ReturnType<typeof createTestDb>;
	let rules: TransactionRuleService;
	let ledger: TransactionService;
	let apply: TransactionRuleApplyService;
	let checking: string;
	let payeeId: string;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values(
				["ana", "bo", "outsider"].map((id) => ({
					id,
					name: id,
					email: `${id}@example.com`,
				})),
			)
			.run();
		db.insert(schema.budget)
			.values({ id: "b", name: "B", createdBy: "ana" })
			.run();
		db.insert(schema.budgetMember)
			.values([
				{ id: "m1", budgetId: "b", userId: "ana", role: "owner" },
				{ id: "m2", budgetId: "b", userId: "bo", role: "viewer" },
			])
			.run();
		rules = new TransactionRuleService(db);
		ledger = new TransactionService(db);
		apply = new TransactionRuleApplyService(db);
		checking = new AccountService(db).create("b", {
			name: "Joint",
			type: "checking",
		}).id;
		payeeId = new PayeeService(db).create(
			"b",
			{ name: "Corner Shop" },
			"owner",
		).id;
	});

	const actions = (extra: Record<string, unknown> = {}) => ({
		classification: { type: "unchanged" as const },
		addTagIds: [],
		removeTagIds: [],
		...extra,
	});

	it("saves Member Attribution conditions and actions for members, Viewers included", () => {
		const rule = rules.create(
			"b",
			{
				name: "Bo's shop",
				conditions: [
					{ field: "memberAttribution", operator: "is", userIds: ["bo"] },
				],
				actions: actions({ setMemberAttribution: { userId: "bo" } }),
			},
			"owner",
		);
		expect(rule.actions.setMemberAttribution).toEqual({ userId: "bo" });
		expect(rule.conditions[0]).toMatchObject({ userIds: ["bo"] });
	});

	it("rejects naming someone outside the Budget", () => {
		expect(() =>
			rules.create(
				"b",
				{
					name: "x",
					conditions: [{ field: "payee", operator: "is", payeeIds: [payeeId] }],
					actions: actions({ setMemberAttribution: { userId: "outsider" } }),
				},
				"owner",
			),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() =>
			rules.create(
				"b",
				{
					name: "y",
					conditions: [
						{
							field: "memberAttribution",
							operator: "is",
							userIds: ["outsider"],
						},
					],
					actions: actions(),
				},
				"owner",
			),
		).toThrow(expect.objectContaining({ status: 404 }));
	});

	it("sets attribution on a newly imported row, overriding the account's", () => {
		rules.create(
			"b",
			{
				name: "Shop is Bo's",
				conditions: [{ field: "payee", operator: "is", payeeIds: [payeeId] }],
				actions: actions({ setMemberAttribution: { userId: "bo" } }),
			},
			"owner",
		);
		const [id] = db.transaction((tx) =>
			ingestPostedRows(
				tx,
				{ id: checking, budgetId: "b" },
				[
					{
						date: "2026-01-05",
						amount: -500,
						originalStatement: "CORNER SHOP",
						payeeName: "Corner Shop",
						memo: null,
						externalId: "e1",
					},
				],
				{ cleared: false },
			),
		);
		expect(
			db
				.select()
				.from(schema.transaction)
				.where(eq(schema.transaction.id, id))
				.get()?.attributedUserId,
		).toBe("bo");
	});

	it("matches on the row's attribution with is and is not", () => {
		const accounts = new AccountService(db);
		accounts.update("b", checking, { attributedUserId: "bo" });
		const mine = ledger.create("b", {
			accountId: checking,
			date: "2026-01-01",
			amount: -100,
		});
		const shared = ledger.create("b", {
			accountId: checking,
			date: "2026-01-02",
			amount: -100,
			attributedUserId: null,
		});
		const isBo = rules.create(
			"b",
			{
				name: "Bo's rows get a memo",
				conditions: [
					{ field: "memberAttribution", operator: "is", userIds: ["bo"] },
				],
				actions: actions({ setMemo: { mode: "replace", text: "bo" } }),
			},
			"owner",
		);
		const isNotBo = rules.create(
			"b",
			{
				name: "Others get a memo",
				conditions: [
					{ field: "memberAttribution", operator: "is_not", userIds: ["bo"] },
				],
				actions: actions({ setMemo: { mode: "replace", text: "other" } }),
			},
			"owner",
		);
		for (const [ruleId, expected] of [
			[isBo.id, { [mine.id]: "bo" }],
			[isNotBo.id, { [shared.id]: "other" }],
		] as const) {
			const { previewVersion } = apply.preview("b", { ruleId }, "editor");
			apply.apply("b", { ruleId, previewVersion }, "editor");
			for (const [rowId, memo] of Object.entries(expected))
				expect(ledger.getById("b", rowId).memo).toBe(memo);
		}
	});

	it("applies Set Member Attribution retroactively and Undo restores it", () => {
		const row = ledger.create("b", {
			accountId: checking,
			date: "2026-01-01",
			amount: -100,
			payeeId,
			splits: undefined,
		});
		const rule = rules.create(
			"b",
			{
				name: "Shop is Bo's",
				conditions: [{ field: "payee", operator: "is", payeeIds: [payeeId] }],
				actions: actions({ setMemberAttribution: { userId: "bo" } }),
			},
			"owner",
		);
		const { previewVersion } = apply.preview(
			"b",
			{ ruleId: rule.id },
			"editor",
		);
		const result = apply.apply(
			"b",
			{ ruleId: rule.id, previewVersion },
			"editor",
		);
		expect(result.updatedCount).toBe(1);
		expect(ledger.getById("b", row.id).attributedUserId).toBe("bo");
		apply.undo("b", { batchId: result.batchId ?? "" }, "editor");
		expect(ledger.getById("b", row.id).attributedUserId).toBeNull();
	});

	it("shows the attribution change in a rule preview", () => {
		ledger.create("b", {
			accountId: checking,
			date: "2026-01-01",
			amount: -100,
			payeeId,
		});
		const preview = rules.preview("b", {
			rule: {
				name: "Shop is Bo's",
				conditions: [{ field: "payee", operator: "is", payeeIds: [payeeId] }],
				actions: actions({ setMemberAttribution: { userId: "bo" } }),
			},
			position: 0,
		});
		expect(preview.total).toBe(1);
		expect(preview.rows[0].before.attributedUserId).toBeNull();
		expect(preview.rows[0].after.attributedUserId).toBe("bo");
	});
});

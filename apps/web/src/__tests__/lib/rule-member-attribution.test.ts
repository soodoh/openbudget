import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { AccountService } from "@/lib/services/account-service";
import { CategoryService } from "@/lib/services/category-service";
import { MemberService } from "@/lib/services/member-service";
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

	it("propagates retroactive Set Member Attribution to inherited split lines on already-split rows and Undo restores them", () => {
		const categories = new CategoryService(db);
		const group = categories.createGroup("b", { name: "Everyday" });
		const food = categories.createCategory("b", group.id, { name: "Food" }).id;
		const gear = categories.createCategory("b", group.id, { name: "Gear" }).id;

		// Split row starting Shared (`null`): first line inherits Shared, second overrides to Ana.
		const sharedSplit = ledger.create("b", {
			accountId: checking,
			date: "2026-01-01",
			amount: -300,
			payeeId,
			splits: [
				{ amount: -200, categoryId: food },
				{ amount: -100, categoryId: gear, attributedUserId: "ana" },
			],
		});
		// Split row starting attributed to Ana: first line inherits Ana, second overrides to Shared (`null`).
		const anaSplit = ledger.create("b", {
			accountId: checking,
			date: "2026-01-02",
			amount: -400,
			payeeId,
			attributedUserId: "ana",
			splits: [
				{ amount: -250, categoryId: food },
				{ amount: -150, categoryId: gear, attributedUserId: null },
			],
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
		expect(result.updatedCount).toBe(2);

		const byAmount = (entry: ReturnType<typeof ledger.getById>) =>
			[...entry.splits]
				.sort((a, b) => a.amount - b.amount)
				.map((s) => [s.amount, s.attributedUserId]);

		const afterShared = ledger.getById("b", sharedSplit.id);
		expect(afterShared.attributedUserId).toBe("bo");
		expect(byAmount(afterShared)).toEqual([
			[-200, "bo"],
			[-100, "ana"],
		]);

		const afterAna = ledger.getById("b", anaSplit.id);
		expect(afterAna.attributedUserId).toBe("bo");
		expect(byAmount(afterAna)).toEqual([
			[-250, "bo"],
			[-150, null],
		]);

		apply.undo("b", { batchId: result.batchId ?? "" }, "editor");

		const restoredShared = ledger.getById("b", sharedSplit.id);
		expect(restoredShared.attributedUserId).toBeNull();
		expect(byAmount(restoredShared)).toEqual([
			[-200, null],
			[-100, "ana"],
		]);

		const restoredAna = ledger.getById("b", anaSplit.id);
		expect(restoredAna.attributedUserId).toBe("ana");
		expect(byAmount(restoredAna)).toEqual([
			[-250, "ana"],
			[-150, null],
		]);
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

	it("applies per-split Set Member Attribution on Auto-Split rules, previews it, and falls back to Shared on member removal", () => {
		const categories = new CategoryService(db);
		const group = categories.createGroup("b", { name: "Everyday" });
		const food = categories.createCategory("b", group.id, {
			name: "Food",
		}).id;
		const gear = categories.createCategory("b", group.id, {
			name: "Gear",
		}).id;

		expect(() =>
			rules.create(
				"b",
				{
					name: "Outsider split",
					conditions: [{ field: "payee", operator: "is", payeeIds: [payeeId] }],
					actions: {
						classification: {
							type: "autoSplit",
							mode: "percent",
							lines: [
								{
									categoryId: food,
									attributedUserId: "outsider",
									share: { type: "percent", basisPoints: 5000 },
								},
								{
									categoryId: gear,
									share: { type: "percent", basisPoints: 5000 },
								},
							],
						},
					},
				},
				"owner",
			),
		).toThrow(expect.objectContaining({ status: 404 }));

		new AccountService(db).update("b", checking, { attributedUserId: "ana" });
		const rule = rules.create(
			"b",
			{
				name: "Split between Shared, Bo, and inherited Ana",
				conditions: [{ field: "payee", operator: "is", payeeIds: [payeeId] }],
				actions: {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: food,
								attributedUserId: null,
								share: { type: "percent", basisPoints: 4000 },
							},
							{
								categoryId: gear,
								attributedUserId: "bo",
								share: { type: "percent", basisPoints: 4000 },
							},
							{
								categoryId: food,
								share: { type: "percent", basisPoints: 2000 },
							},
						],
					},
				},
			},
			"owner",
		);

		const [importedId] = db.transaction((tx) =>
			ingestPostedRows(
				tx,
				{ id: checking, budgetId: "b" },
				[
					{
						date: "2026-01-06",
						amount: -1000,
						originalStatement: "CORNER SHOP",
						payeeName: "Corner Shop",
						memo: null,
						externalId: "e-split",
					},
				],
				{ cleared: false },
			),
		);
		const imported = ledger.getById("b", importedId);
		expect(imported.attributedUserId).toBe("ana");
		expect(imported.splits.map((s) => s.attributedUserId)).toEqual([
			null,
			"bo",
			"ana",
		]);

		const existing = ledger.create("b", {
			accountId: checking,
			date: "2026-01-07",
			amount: -1000,
			payeeId,
		});
		const preview = rules.preview("b", {
			ruleId: rule.id,
			rule: {
				name: rule.name,
				conditions: rule.conditions,
				actions: rule.actions,
			},
			position: 0,
		});
		const previewCard = preview.rows.find(
			(r) => r.transactionId === existing.id,
		);
		expect(
			previewCard?.after.splitLines?.map((l) => l.attributedUserId),
		).toEqual([null, "bo", undefined]);

		const { previewVersion } = apply.preview(
			"b",
			{ ruleId: rule.id },
			"editor",
		);
		const batch = apply.apply(
			"b",
			{ ruleId: rule.id, previewVersion },
			"editor",
		);
		expect(
			ledger.getById("b", existing.id).splits.map((s) => s.attributedUserId),
		).toEqual([null, "bo", "ana"]);

		apply.undo("b", { batchId: batch.batchId ?? "" }, "editor");
		expect(ledger.getById("b", existing.id).splits).toEqual([]);

		// Removing Bo falls Bo's split line back to Shared (`null`) while keeping inherited lines intact.
		new MemberService(db).remove("b", "m2");
		const updatedRule = rules.list("b").find((r) => r.id === rule.id);
		expect(updatedRule?.hasWarning).toBe(true);
		if (updatedRule?.actions.classification.type === "autoSplit") {
			expect(
				updatedRule.actions.classification.lines.map((l) => l.attributedUserId),
			).toEqual([null, null, undefined]);
		} else {
			expect.unreachable();
		}
	});

	describe("Undo after a member was demoted or removed", () => {
		let members: MemberService;

		beforeEach(() => {
			members = new MemberService(db);
			members.updateRole("b", "m2", "editor");
		});

		/** Applies a Corner Shop rule with `extra` and returns its Undo. */
		function applyRule(extra: Record<string, unknown>) {
			const rule = rules.create(
				"b",
				{
					name: "Shop",
					conditions: [{ field: "payee", operator: "is", payeeIds: [payeeId] }],
					actions: actions(extra),
				},
				"owner",
			);
			const { previewVersion } = apply.preview(
				"b",
				{ ruleId: rule.id },
				"editor",
			);
			const { batchId } = apply.apply(
				"b",
				{ ruleId: rule.id, previewVersion },
				"editor",
			);
			return () => apply.undo("b", { batchId: batchId ?? "" }, "editor");
		}

		const change = {
			demoted: () => members.updateRole("b", "m2", "viewer"),
			removed: () => members.remove("b", "m2"),
		};

		it.each(["demoted", "removed"] as const)(
			"returns a row assigned to a %s Reviewer to Anyone",
			(kind) => {
				const assign = (reviewerId: string) =>
					ledger.create("b", {
						accountId: checking,
						date: "2026-01-01",
						amount: -100,
						payeeId,
						reviewStatus: "needs_review",
						reviewerId,
					}).id;
				const bos = assign("bo");
				const anas = assign("ana");
				const undo = applyRule({
					setReviewStatus: { status: "reviewed" },
				});
				expect(ledger.getById("b", bos).reviewStatus).toBe("reviewed");

				change[kind]();
				undo();

				expect(ledger.getById("b", bos)).toMatchObject({
					reviewStatus: "needs_review",
					reviewerId: null,
				});
				expect(ledger.getById("b", anas)).toMatchObject({
					reviewStatus: "needs_review",
					reviewerId: "ana",
				});
			},
		);

		it("keeps the reviewer a Reviewed row recorded", () => {
			const { id } = ledger.create("b", {
				accountId: checking,
				date: "2026-01-01",
				amount: -100,
				payeeId,
				reviewStatus: "reviewed",
				reviewerId: "bo",
			});
			const undo = applyRule({ setMemo: { mode: "replace", text: "shop" } });
			change.demoted();
			undo();
			expect(ledger.getById("b", id)).toMatchObject({
				memo: null,
				reviewStatus: "reviewed",
				reviewerId: "bo",
			});
		});

		it.each([
			["demoted", "bo"],
			["removed", null],
		] as const)(
			"restores a %s member's attribution on rows and split lines as %s",
			(kind, expected) => {
				const categories = new CategoryService(db);
				const group = categories.createGroup("b", { name: "Everyday" });
				const food = categories.createCategory("b", group.id, {
					name: "Food",
				}).id;
				const { id } = ledger.create("b", {
					accountId: checking,
					date: "2026-01-01",
					amount: -300,
					payeeId,
					attributedUserId: "bo",
					splits: [
						{ amount: -200, categoryId: food },
						{ amount: -100, categoryId: food, attributedUserId: "ana" },
					],
				});
				const undo = applyRule({ setMemberAttribution: { userId: "ana" } });
				expect(
					ledger.getById("b", id).splits.map((line) => line.attributedUserId),
				).toEqual(["ana", "ana"]);

				change[kind]();
				undo();

				const restored = ledger.getById("b", id);
				expect(restored.attributedUserId).toBe(expected);
				expect(
					[...restored.splits]
						.sort((a, b) => a.amount - b.amount)
						.map((line) => line.attributedUserId),
				).toEqual([expected, "ana"]);
			},
		);
	});
});

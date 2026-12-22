import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { CreateTransactionInput } from "@/lib/contracts/ledger";
import type {
	RuleActions,
	RuleActionsInput,
	RuleClassification,
	RuleConditionInput,
} from "@/lib/contracts/transaction-rules";
import { ingestPostedRows } from "@/lib/services/posted-row-ingestion";
import { ingestTransactionBatch } from "@/lib/services/transaction-batch-ingestion";
import { TransactionRuleApplyService } from "@/lib/services/transaction-rule-apply-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

/** What every path is given about the row, on an account attributed to Ana. */
const FACTS = {
	date: "2026-05-14",
	amount: -1_000,
	originalStatement: "SQ *CORNER SHOP 0423",
	payeeName: "Corner Shop",
	memo: "card 1234",
};

/** What the ledger holds for the row when no rule changes it. */
const UNCHANGED = {
	payeeName: "Corner Shop",
	categoryId: null as string | null,
	memo: "card 1234" as string | null,
	tagIds: [] as string[],
	isHidden: false,
	reviewStatus: "needs_review",
	reviewerId: null as string | null,
	attributedUserId: "ana" as string | null,
	goalId: null as string | null,
	goalLinkKind: null as string | null,
	splits: [] as {
		amount: number;
		categoryId: string | null;
		payeeId: string | null;
		memo: string | null;
		tagIds: string[];
		attributedUserId: string | null;
		goalId: string | null;
		goalLinkKind: string | null;
	}[],
	/** The other side of the transfer the row became. */
	counterpart: null as {
		accountId: string;
		amount: number;
		date: string;
		linksBack: boolean;
	} | null,
};
type SavedOutcome = typeof UNCHANGED;

interface ParityCase {
	/** One matching rule per entry, in cascade order. */
	rules: RuleActionsInput[];
	/** The fields the rules change; the rest stay as in `UNCHANGED`. */
	expected: Partial<SavedOutcome>;
}

/** Every rule action, so a new one fails `typecheck` until it has a case. */
type ActionCase =
	| Exclude<keyof RuleActions, "classification">
	| Exclude<RuleClassification["type"], "unchanged">;

// The two fields are only valid together.
const LINK_TO_GOAL: ParityCase = {
	rules: [{ linkGoalId: "japan-trip", goalLinkKind: "spend_from_goal" }],
	expected: { goalId: "japan-trip", goalLinkKind: "spend_from_goal" },
};

const CASES: Record<ActionCase, ParityCase> = {
	setPayeeId: {
		rules: [{ setPayeeId: "blue-bottle" }],
		expected: { payeeName: "Blue Bottle" },
	},
	setPayeeName: {
		rules: [{ setPayeeName: "New Shop" }],
		expected: { payeeName: "New Shop" },
	},
	setCategory: {
		rules: [{ classification: { type: "setCategory", categoryId: "food" } }],
		expected: { categoryId: "food" },
	},
	convertToTransfer: {
		rules: [
			{
				classification: {
					type: "convertToTransfer",
					targetAccountId: "savings",
				},
			},
		],
		expected: {
			counterpart: {
				accountId: "savings",
				amount: 1_000,
				date: "2026-05-14",
				linksBack: true,
			},
		},
	},
	// Shared, a named member and an inherited line; the row's Goal link moves to
	// the lines.
	autoSplit: {
		rules: [
			{
				...LINK_TO_GOAL.rules[0],
				classification: {
					type: "autoSplit",
					mode: "percent",
					lines: [
						{
							categoryId: "food",
							payeeId: "blue-bottle",
							memo: "beans",
							tagIds: ["online"],
							attributedUserId: null,
							share: { type: "percent", basisPoints: 5_000 },
						},
						{
							categoryId: "gear",
							attributedUserId: "bo",
							share: { type: "percent", basisPoints: 3_000 },
						},
						{
							categoryId: "food",
							share: { type: "percent", basisPoints: 2_000 },
						},
					],
				},
			},
		],
		expected: {
			splits: [
				{
					amount: -500,
					categoryId: "food",
					payeeId: "blue-bottle",
					memo: "beans",
					tagIds: ["online"],
					attributedUserId: null,
					goalId: "japan-trip",
					goalLinkKind: "spend_from_goal",
				},
				{
					amount: -300,
					categoryId: "gear",
					payeeId: null,
					memo: null,
					tagIds: [],
					attributedUserId: "bo",
					goalId: "japan-trip",
					goalLinkKind: "spend_from_goal",
				},
				{
					amount: -200,
					categoryId: "food",
					payeeId: null,
					memo: null,
					tagIds: [],
					attributedUserId: "ana",
					goalId: "japan-trip",
					goalLinkKind: "spend_from_goal",
				},
			],
		},
	},
	addTagIds: {
		rules: [{ addTagIds: ["online", "trip"] }],
		expected: { tagIds: ["online", "trip"] },
	},
	// An imported row has no Tags of its own, so an earlier rule adds them.
	removeTagIds: {
		rules: [{ addTagIds: ["online", "trip"] }, { removeTagIds: ["online"] }],
		expected: { tagIds: ["trip"] },
	},
	setMemo: {
		rules: [{ setMemo: { mode: "append", text: "weekly" } }],
		expected: { memo: "card 1234 · weekly" },
	},
	setHidden: {
		rules: [{ setHidden: true }],
		expected: { isHidden: true },
	},
	setReviewStatus: {
		rules: [{ setReviewStatus: { status: "needs_review", reviewerId: "bo" } }],
		expected: { reviewStatus: "needs_review", reviewerId: "bo" },
	},
	linkGoalId: LINK_TO_GOAL,
	goalLinkKind: LINK_TO_GOAL,
	setMemberAttribution: {
		rules: [{ setMemberAttribution: { userId: "bo" } }],
		expected: { attributedUserId: "bo" },
	},
};

describe("Transaction Rule outcomes", () => {
	let db: ReturnType<typeof createTestDb>;
	let ledger: TransactionService;
	let rules: TransactionRuleService;

	beforeEach(() => {
		db = createTestDb();
		ledger = new TransactionService(db);
		rules = new TransactionRuleService(db);
		db.insert(schema.user)
			.values(
				["ana", "bo"].map((id) => ({
					id,
					name: id,
					email: `${id}@example.com`,
				})),
			)
			.run();
		db.insert(schema.budget)
			.values({
				id: "b",
				name: "Household",
				// Goal links need Forecast Mode.
				mode: "forecast",
				forecastLayout: "category",
				createdBy: "ana",
			})
			.run();
		db.insert(schema.budgetMember)
			.values([
				{ id: "m1", budgetId: "b", userId: "ana", role: "owner" },
				{ id: "m2", budgetId: "b", userId: "bo", role: "editor" },
			])
			.run();
		db.insert(schema.financialAccount)
			.values([
				{
					id: "checking",
					budgetId: "b",
					name: "Checking",
					type: "checking",
					attributedUserId: "ana",
				},
				{ id: "savings", budgetId: "b", name: "Savings", type: "savings" },
			])
			.run();
		db.insert(schema.categoryGroup)
			.values({ id: "living", budgetId: "b", name: "Living", kind: "expense" })
			.run();
		db.insert(schema.category)
			.values(
				["food", "gear"].map((id) => ({ id, groupId: "living", name: id })),
			)
			.run();
		db.insert(schema.payee)
			.values({ id: "blue-bottle", budgetId: "b", name: "Blue Bottle" })
			.run();
		db.insert(schema.tag)
			.values(["online", "trip"].map((id) => ({ id, budgetId: "b", name: id })))
			.run();
		db.insert(schema.goal)
			.values({
				id: "japan-trip",
				budgetId: "b",
				kind: "save_up",
				name: "Japan Trip",
				targetAmount: 800_000,
			})
			.run();
	});

	const CORNER_SHOP: RuleConditionInput = {
		field: "originalStatement",
		operator: "contains",
		value: "CORNER SHOP",
	};

	function addRule(
		actions: RuleActionsInput,
		conditions: RuleConditionInput[] = [CORNER_SHOP],
	) {
		rules.create("b", { name: "Rule", conditions, actions }, "owner");
	}

	/** A create with `apply_rules`, as `/api/v1` ingests it. */
	function createApplyingRules(
		overrides: Partial<CreateTransactionInput> = {},
	) {
		const draft = { accountId: "checking", ...FACTS, ...overrides };
		const [outcome] = ingestTransactionBatch(
			db,
			"b",
			[{ draft, importId: null, applyRules: true }],
			"owner",
		);
		if (outcome.status === "failed") throw outcome.error;
		return ledger.getById("b", outcome.transactionId);
	}

	/** Saves `FACTS` through one public path and returns the row's id. */
	const PATHS = {
		ingest: () =>
			db.transaction((tx) =>
				ingestPostedRows(
					tx,
					{ id: "checking", budgetId: "b" },
					[{ ...FACTS, externalId: "bank:1" }],
					{ cleared: false },
				),
			)[0],
		"Run All": () => {
			// A plain create runs no rules, so the row is there for Run All.
			const { id } = ledger.create("b", {
				accountId: "checking",
				...FACTS,
				reviewStatus: "needs_review",
			});
			const applies = new TransactionRuleApplyService(db);
			const { previewVersion } = applies.preview(
				"b",
				{ ruleId: null },
				"owner",
			);
			applies.apply("b", { ruleId: null, previewVersion }, "owner");
			return id;
		},
		"create with apply_rules": () => createApplyingRules().id,
	};
	const PATH_NAMES = Object.keys(PATHS) as (keyof typeof PATHS)[];

	function savedOutcome(id: string): SavedOutcome {
		const row = ledger.getById("b", id);
		const other = row.transferTransactionId
			? ledger.getById("b", row.transferTransactionId)
			: null;
		return {
			payeeName: row.payeeName ?? "",
			categoryId: row.categoryId,
			memo: row.memo,
			tagIds: row.tags.map((tag) => tag.id).sort(),
			isHidden: row.isHidden,
			reviewStatus: row.reviewStatus,
			reviewerId: row.reviewerId,
			attributedUserId: row.attributedUserId ?? null,
			goalId: row.goalId ?? null,
			goalLinkKind: row.goalLinkKind ?? null,
			splits: row.splits.map((line) => ({
				amount: line.amount,
				categoryId: line.categoryId,
				payeeId: line.payeeId,
				memo: line.memo,
				tagIds: line.tags.map((tag) => tag.id),
				attributedUserId: line.attributedUserId ?? null,
				goalId: line.goalId ?? null,
				goalLinkKind: line.goalLinkKind ?? null,
			})),
			counterpart: other && {
				accountId: other.accountId,
				amount: other.amount,
				date: other.date,
				linksBack: other.transferTransactionId === id,
			},
		};
	}

	describe.each(PATH_NAMES)("on %s", (path) => {
		it.each(Object.entries(CASES))(
			"saves what %s does",
			(_action, { rules: cascade, expected }) => {
				for (const actions of cascade) addRule(actions);
				expect(savedOutcome(PATHS[path]())).toEqual({
					...UNCHANGED,
					...expected,
				});
			},
		);

		it("saves a row a rule marks Reviewed", () => {
			addRule({ setReviewStatus: { status: "reviewed" } });
			expect(savedOutcome(PATHS[path]())).toEqual({
				...UNCHANGED,
				reviewStatus: "reviewed",
			});
		});

		it.each([
			["is", "matched"],
			["is_not", "card 1234"],
		] as const)(
			"matches Member Attribution %s against the account's member",
			(operator, memo) => {
				addRule({ setMemo: { mode: "replace", text: "matched" } }, [
					{ field: "memberAttribution", operator, userIds: ["ana"] },
				]);
				expect(savedOutcome(PATHS[path]()).memo).toBe(memo);
			},
		);
	});

	it.each([
		["is", "matched"],
		["is_not", "card 1234"],
	] as const)(
		"matches Member Attribution %s in the X-Ray sandbox as on save",
		(operator, memo) => {
			addRule({ setMemo: { mode: "replace", text: "matched" } }, [
				{ field: "memberAttribution", operator, userIds: ["ana"] },
			]);
			const { after } = rules.xray("b", {
				source: "sandbox",
				transaction: {
					accountId: "checking",
					amount: FACTS.amount,
					originalStatement: FACTS.originalStatement,
					payeeName: FACTS.payeeName,
					memo: FACTS.memo,
					categoryId: null,
					tagIds: [],
					reconciled: false,
					alreadySplit: false,
					entryKind: "normal",
				},
			});
			expect(after).toMatchObject({ attributedUserId: "ana", memo });
		},
	);

	describe("a draft created with apply_rules", () => {
		it("stays Shared when it says so, for conditions and on save", () => {
			addRule({ setMemo: { mode: "replace", text: "not Ana's" } }, [
				{ field: "memberAttribution", operator: "is_not", userIds: ["ana"] },
			]);
			expect(createApplyingRules({ attributedUserId: null })).toMatchObject({
				attributedUserId: null,
				memo: "not Ana's",
			});
		});

		it("keeps its Goal link when no rule matches", () => {
			addRule(LINK_TO_GOAL.rules[0]);
			expect(
				createApplyingRules({
					originalStatement: "OTHER",
					goalId: "japan-trip",
					goalLinkKind: "contribution",
				}),
			).toMatchObject({ goalId: "japan-trip", goalLinkKind: "contribution" });
		});

		it("is rejected for an incomplete Goal link", () => {
			expect(() => createApplyingRules({ goalId: "japan-trip" })).toThrow(
				expect.objectContaining({ status: 422 }),
			);
		});
	});
});

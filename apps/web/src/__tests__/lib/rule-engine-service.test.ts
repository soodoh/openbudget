import { describe, expect, it } from "vitest";
import {
	type RuleActionsInput,
	type RuleConditionInput,
	ruleActionsSchema,
	ruleConditionSchema,
	type TransactionRuleDefinition,
} from "@/lib/contracts/transaction-rules";
import {
	createRuleEngineCatalog,
	evaluateTransactionRules,
	type RuleSubject,
} from "@/lib/services/rule-engine-service";

const catalog = createRuleEngineCatalog({
	payees: [
		{ id: "amazon", name: "Amazon", autoCategoryId: "shopping" },
		{ id: "costco", name: "Costco", autoCategoryId: null },
	],
	categoryIds: ["shopping", "groceries", "dining"],
	tagIds: ["online", "household", "gift"],
	reviewerIds: ["editor-1"],
});

function subject(overrides: Partial<RuleSubject> = {}): RuleSubject {
	return {
		accountId: "checking",
		amount: -2500,
		originalStatement: "AMZN MKTP US*123",
		payee: { id: null, name: "AMZN MKTP US*123" },
		categoryId: null,
		isSplit: false,
		transferAccountId: null,
		memo: null,
		tagIds: [],
		isHidden: false,
		reviewStatus: "needs_review",
		reviewerId: null,
		attributedUserId: null,
		goalId: null,
		goalLinkKind: null,
		entryKind: "normal",
		...overrides,
	};
}

let nextPriority = 0;
function rule(
	conditions: RuleConditionInput[],
	actions: RuleActionsInput,
	overrides: Partial<TransactionRuleDefinition> = {},
): TransactionRuleDefinition {
	const priority = nextPriority++;
	return {
		id: `rule-${priority}`,
		name: `Rule ${priority}`,
		priority,
		enabled: true,
		stopProcessing: false,
		conditions: conditions.map((c) => ruleConditionSchema.parse(c)),
		actions: ruleActionsSchema.parse(actions),
		...overrides,
	};
}

const statementContains = (value: string): RuleConditionInput => ({
	field: "originalStatement",
	operator: "contains",
	value,
});
const payeeIs = (...payeeIds: string[]): RuleConditionInput => ({
	field: "payee",
	operator: "is",
	payeeIds,
});

describe("evaluateTransactionRules", () => {
	it("runs the worked example: rename, accumulate Tags, stop, then fall back to the Payee's category", () => {
		const rules = [
			rule([statementContains("amzn mktp")], {
				setPayeeId: "amazon",
				addTagIds: ["online"],
			}),
			rule(
				[payeeIs("amazon")],
				{ addTagIds: ["household"] },
				{
					stopProcessing: true,
				},
			),
			rule([payeeIs("amazon")], {
				classification: { type: "setCategory", categoryId: "groceries" },
			}),
		];

		const result = evaluateTransactionRules(subject(), rules, catalog);

		expect(result.after).toMatchObject({
			payee: { id: "amazon", name: "Amazon" },
			tagIds: ["online", "household"],
			categoryId: "shopping",
		});
		expect(result.steps.map((step) => step.status)).toEqual([
			"matched",
			"stopped_chain",
			"halted",
		]);
		expect(result.steps[2]).toMatchObject({
			haltedByRuleId: rules[1].id,
			changes: [],
		});
		expect(result.fallback).toEqual({
			status: "applied",
			payeeId: "amazon",
			categoryId: "shopping",
		});
		expect(result.matchedRuleIds).toEqual([rules[0].id, rules[1].id]);
	});

	describe("conditions", () => {
		const row = subject({
			accountId: "checking",
			amount: -2500,
			originalStatement: "Blue Bottle Coffee #42",
			payee: { id: "costco", name: "Costco" },
			categoryId: "dining",
			memo: "Team Lunch",
			tagIds: ["online", "gift"],
		});

		it.each<[string, RuleConditionInput, boolean]>([
			// Original Statement (case-insensitive)
			[
				"statement contains",
				{ field: "originalStatement", operator: "contains", value: "BOTTLE" },
				true,
			],
			[
				"statement contains miss",
				{ field: "originalStatement", operator: "contains", value: "tea" },
				false,
			],
			[
				"statement equals",
				{
					field: "originalStatement",
					operator: "equals",
					value: "blue bottle coffee #42",
				},
				true,
			],
			[
				"statement equals miss",
				{
					field: "originalStatement",
					operator: "equals",
					value: "blue bottle",
				},
				false,
			],
			[
				"statement starts with",
				{
					field: "originalStatement",
					operator: "starts_with",
					value: "blue b",
				},
				true,
			],
			[
				"statement starts with miss",
				{
					field: "originalStatement",
					operator: "starts_with",
					value: "coffee",
				},
				false,
			],
			[
				"statement not contains",
				{ field: "originalStatement", operator: "not_contains", value: "tea" },
				true,
			],
			[
				"statement not contains miss",
				{
					field: "originalStatement",
					operator: "not_contains",
					value: "coffee",
				},
				false,
			],
			[
				"statement not equals",
				{
					field: "originalStatement",
					operator: "not_equals",
					value: "blue bottle",
				},
				true,
			],
			[
				"statement not equals miss",
				{
					field: "originalStatement",
					operator: "not_equals",
					value: "BLUE BOTTLE COFFEE #42",
				},
				false,
			],
			// Payee
			[
				"payee is",
				{ field: "payee", operator: "is", payeeIds: ["amazon", "costco"] },
				true,
			],
			[
				"payee is miss",
				{ field: "payee", operator: "is", payeeIds: ["amazon"] },
				false,
			],
			[
				"payee is not",
				{ field: "payee", operator: "is_not", payeeIds: ["amazon"] },
				true,
			],
			[
				"payee is not miss",
				{ field: "payee", operator: "is_not", payeeIds: ["costco"] },
				false,
			],
			[
				"payee contains",
				{ field: "payee", operator: "contains", value: "cost" },
				true,
			],
			[
				"payee contains miss",
				{ field: "payee", operator: "contains", value: "amaz" },
				false,
			],
			[
				"payee not contains",
				{ field: "payee", operator: "not_contains", value: "amaz" },
				true,
			],
			[
				"payee not contains miss",
				{ field: "payee", operator: "not_contains", value: "COST" },
				false,
			],
			// Amount: direction gate, then magnitude
			[
				"outflow =",
				{ field: "amount", direction: "outflow", operator: "=", amount: 2500 },
				true,
			],
			[
				"inflow = on an outflow",
				{ field: "amount", direction: "inflow", operator: "=", amount: 2500 },
				false,
			],
			[
				"any =",
				{ field: "amount", direction: "any", operator: "=", amount: 2500 },
				true,
			],
			[
				"= miss",
				{ field: "amount", direction: "any", operator: "=", amount: 2499 },
				false,
			],
			[
				">",
				{ field: "amount", direction: "any", operator: ">", amount: 2499 },
				true,
			],
			[
				"> miss at the boundary",
				{ field: "amount", direction: "any", operator: ">", amount: 2500 },
				false,
			],
			[
				">= at the boundary",
				{ field: "amount", direction: "any", operator: ">=", amount: 2500 },
				true,
			],
			[
				">= miss",
				{ field: "amount", direction: "any", operator: ">=", amount: 2501 },
				false,
			],
			[
				"<",
				{ field: "amount", direction: "any", operator: "<", amount: 2501 },
				true,
			],
			[
				"< miss at the boundary",
				{ field: "amount", direction: "any", operator: "<", amount: 2500 },
				false,
			],
			[
				"<= at the boundary",
				{ field: "amount", direction: "any", operator: "<=", amount: 2500 },
				true,
			],
			[
				"<= miss",
				{ field: "amount", direction: "any", operator: "<=", amount: 2499 },
				false,
			],
			[
				"between inclusive",
				{
					field: "amount",
					direction: "outflow",
					operator: "between",
					min: 2500,
					max: 3000,
				},
				true,
			],
			[
				"between miss",
				{
					field: "amount",
					direction: "any",
					operator: "between",
					min: 100,
					max: 2499,
				},
				false,
			],
			// Account
			[
				"account is",
				{
					field: "account",
					operator: "is",
					accountIds: ["savings", "checking"],
				},
				true,
			],
			[
				"account is miss",
				{ field: "account", operator: "is", accountIds: ["savings"] },
				false,
			],
			[
				"account is not",
				{ field: "account", operator: "is_not", accountIds: ["savings"] },
				true,
			],
			[
				"account is not miss",
				{ field: "account", operator: "is_not", accountIds: ["checking"] },
				false,
			],
			// Category
			[
				"category is",
				{ field: "category", operator: "is", categoryIds: ["dining"] },
				true,
			],
			[
				"category is miss",
				{ field: "category", operator: "is", categoryIds: ["groceries"] },
				false,
			],
			[
				"category is not",
				{ field: "category", operator: "is_not", categoryIds: ["groceries"] },
				true,
			],
			[
				"category is not miss",
				{ field: "category", operator: "is_not", categoryIds: ["dining"] },
				false,
			],
			[
				"category is uncategorized miss",
				{ field: "category", operator: "is_uncategorized" },
				false,
			],
			// Memo
			[
				"memo contains",
				{ field: "memo", operator: "contains", value: "lunch" },
				true,
			],
			[
				"memo contains miss",
				{ field: "memo", operator: "contains", value: "dinner" },
				false,
			],
			[
				"memo not contains",
				{ field: "memo", operator: "not_contains", value: "dinner" },
				true,
			],
			[
				"memo not contains miss",
				{ field: "memo", operator: "not_contains", value: "TEAM" },
				false,
			],
			["memo is empty miss", { field: "memo", operator: "is_empty" }, false],
			// Tags
			[
				"tags has any",
				{ field: "tags", operator: "has_any", tagIds: ["household", "gift"] },
				true,
			],
			[
				"tags has any miss",
				{ field: "tags", operator: "has_any", tagIds: ["household"] },
				false,
			],
			[
				"tags has all",
				{ field: "tags", operator: "has_all", tagIds: ["online", "gift"] },
				true,
			],
			[
				"tags has all miss",
				{ field: "tags", operator: "has_all", tagIds: ["online", "household"] },
				false,
			],
			[
				"tags has none",
				{ field: "tags", operator: "has_none", tagIds: ["household"] },
				true,
			],
			[
				"tags has none miss",
				{ field: "tags", operator: "has_none", tagIds: ["household", "gift"] },
				false,
			],
		])("%s → %s", (_name, condition, matches) => {
			const result = evaluateTransactionRules(
				row,
				[rule([condition], { addTagIds: ["household"] })],
				catalog,
			);
			expect(result.steps[0].status).toBe(
				matches ? "matched" : "condition_not_met",
			);
		});

		it.each<[string, Partial<RuleSubject>, RuleConditionInput]>([
			[
				"inflow on an inflow",
				{ amount: 1000 },
				{ field: "amount", direction: "inflow", operator: "=", amount: 1000 },
			],
			[
				"uncategorized",
				{},
				{ field: "category", operator: "is_uncategorized" },
			],
			[
				"memo is empty when blank",
				{ memo: "  " },
				{ field: "memo", operator: "is_empty" },
			],
			[
				"memo is empty when null",
				{ memo: null },
				{ field: "memo", operator: "is_empty" },
			],
		])("matches %s", (_name, overrides, condition) => {
			const result = evaluateTransactionRules(
				subject(overrides),
				[rule([condition], { addTagIds: ["gift"] })],
				catalog,
			);
			expect(result.steps[0].status).toBe("matched");
		});

		it("does not treat a split row as uncategorized", () => {
			const result = evaluateTransactionRules(
				subject({ isSplit: true }),
				[rule([{ field: "category", operator: "is_uncategorized" }], {})],
				catalog,
			);
			expect(result.steps[0].status).toBe("condition_not_met");
		});

		it("requires every enabled condition, ignores disabled ones, and reports the first that failed", () => {
			const rules = [
				rule(
					[
						statementContains("amzn"),
						{ ...statementContains("nothing like this"), enabled: false },
						{ field: "amount", direction: "inflow", operator: ">", amount: 0 },
					],
					{ addTagIds: ["gift"] },
				),
				rule(
					[
						statementContains("amzn"),
						{ ...statementContains("nothing like this"), enabled: false },
					],
					{ addTagIds: ["online"] },
				),
			];

			const result = evaluateTransactionRules(subject(), rules, catalog);

			expect(result.steps[0]).toMatchObject({
				status: "condition_not_met",
				failedConditionIndex: 2,
			});
			expect(result.steps[1].status).toBe("matched");
			expect(result.after.tagIds).toEqual(["online"]);
		});

		it("never matches a rule whose conditions are all disabled", () => {
			const result = evaluateTransactionRules(
				subject(),
				[
					rule([{ ...statementContains("amzn"), enabled: false }], {
						addTagIds: ["gift"],
					}),
				],
				catalog,
			);
			expect(result.steps[0].status).toBe("condition_not_met");
			expect(result.after.tagIds).toEqual([]);
		});

		it.each([
			[
				"payee is []",
				{ field: "payee", enabled: true, operator: "is", payeeIds: [] },
			],
			[
				"payee is_not []",
				{ field: "payee", enabled: true, operator: "is_not", payeeIds: [] },
			],
			[
				"account is []",
				{ field: "account", enabled: true, operator: "is", accountIds: [] },
			],
			[
				"account is_not []",
				{ field: "account", enabled: true, operator: "is_not", accountIds: [] },
			],
			[
				"category is []",
				{ field: "category", enabled: true, operator: "is", categoryIds: [] },
			],
			[
				"category is_not []",
				{
					field: "category",
					enabled: true,
					operator: "is_not",
					categoryIds: [],
				},
			],
			[
				"tags has_any []",
				{ field: "tags", enabled: true, operator: "has_any", tagIds: [] },
			],
			[
				"tags has_all []",
				{ field: "tags", enabled: true, operator: "has_all", tagIds: [] },
			],
			[
				"tags has_none []",
				{ field: "tags", enabled: true, operator: "has_none", tagIds: [] },
			],
			[
				"memberAttribution is_not []",
				{
					field: "memberAttribution",
					enabled: true,
					operator: "is_not",
					userIds: [],
				},
			],
		] as const)(
			"treats empty list criterion %s as non-matching (defense in depth)",
			(_label, condition) => {
				const result = evaluateTransactionRules(
					subject({
						payee: { id: "amazon", name: "Amazon" },
						categoryId: "groceries",
						tagIds: ["online"],
					}),
					[
						{
							id: "empty-list-rule",
							name: "Empty list",
							priority: 0,
							enabled: true,
							stopProcessing: false,
							conditions: [condition as never],
							actions: {
								classification: { type: "unchanged" },
								addTagIds: ["gift"],
								removeTagIds: [],
							},
						},
					],
					catalog,
				);
				expect(result.steps[0].status).toBe("condition_not_met");
				expect(result.after.tagIds).toEqual(["online"]);
			},
		);
	});

	describe("cascade", () => {
		it("lets later rules match on earlier rules' changes and win on single-value fields", () => {
			const rules = [
				rule([statementContains("amzn")], {
					setPayeeName: "amazon",
					classification: { type: "setCategory", categoryId: "groceries" },
					setHidden: true,
				}),
				rule([{ field: "payee", operator: "contains", value: "Amazon" }], {
					classification: { type: "setCategory", categoryId: "dining" },
					setHidden: false,
				}),
				rule([{ field: "category", operator: "is", categoryIds: ["dining"] }], {
					setReviewStatus: { status: "reviewed" },
				}),
			];

			const result = evaluateTransactionRules(subject(), rules, catalog);

			expect(result.steps.map((s) => s.status)).toEqual([
				"matched",
				"matched",
				"matched",
			]);
			expect(result.after).toMatchObject({
				payee: { id: "amazon", name: "Amazon" },
				categoryId: "dining",
				isHidden: false,
				reviewStatus: "reviewed",
			});
			expect(result.steps[1].changes).toEqual([
				{ field: "category", before: "groceries", after: "dining" },
				{ field: "hidden", before: true, after: false },
			]);
		});

		it("skips disabled rules and halted rules without changing the row, and says why", () => {
			const rules = [
				rule(
					[statementContains("amzn")],
					{ addTagIds: ["gift"] },
					{
						enabled: false,
						name: "Gift wrap",
					},
				),
				rule(
					[statementContains("amzn")],
					{ addTagIds: ["online"] },
					{
						stopProcessing: true,
						name: "Online orders",
					},
				),
				rule([statementContains("amzn")], { addTagIds: ["household"] }),
			];

			const result = evaluateTransactionRules(subject(), rules, catalog);

			expect(result.after.tagIds).toEqual(["online"]);
			expect(result.steps).toEqual([
				expect.objectContaining({ status: "disabled", changes: [] }),
				expect.objectContaining({ status: "stopped_chain" }),
				expect.objectContaining({
					status: "halted",
					haltedByRuleId: rules[1].id,
					haltedByRuleName: "Online orders",
					changes: [],
				}),
			]);
		});

		it("does not stop the chain when a stop rule's conditions are not met", () => {
			const rules = [
				rule([statementContains("costco")], {}, { stopProcessing: true }),
				rule([statementContains("amzn")], { addTagIds: ["online"] }),
			];

			const result = evaluateTransactionRules(subject(), rules, catalog);

			expect(result.steps.map((s) => s.status)).toEqual([
				"condition_not_met",
				"matched",
			]);
		});

		it("runs rules by priority, not by list order", () => {
			const [first, second] = [
				rule([statementContains("amzn")], { setPayeeId: "costco" }),
				rule([statementContains("amzn")], { setPayeeId: "amazon" }),
			];

			const result = evaluateTransactionRules(
				subject(),
				[second, first],
				catalog,
			);

			expect(result.steps.map((s) => s.ruleId)).toEqual([first.id, second.id]);
			expect(result.after.payee?.id).toBe("amazon");
		});

		it("sets a Payee by a new name the caller must create", () => {
			const result = evaluateTransactionRules(
				subject(),
				[rule([statementContains("amzn")], { setPayeeName: "  Corner Shop " })],
				catalog,
			);
			expect(result.after.payee).toEqual({ id: null, name: "Corner Shop" });
		});
	});

	describe("Tags", () => {
		it("accumulates added Tags across rules and removes Tags any rule removes", () => {
			const rules = [
				rule([statementContains("amzn")], { addTagIds: ["online", "gift"] }),
				rule([statementContains("amzn")], {
					addTagIds: ["household", "online"],
					removeTagIds: ["gift"],
				}),
			];

			const result = evaluateTransactionRules(
				subject({ tagIds: ["gift"] }),
				rules,
				catalog,
			);

			expect(result.after.tagIds).toEqual(["online", "household"]);
			expect(result.steps[0].changes).toEqual([
				{ field: "tags", before: ["gift"], after: ["gift", "online"] },
			]);
		});
	});

	describe("Memo", () => {
		it.each<
			[string, string | null, RuleActionsInput["setMemo"], string | null]
		>([
			[
				"replace overwrites",
				"old note",
				{ mode: "replace", text: "new" },
				"new",
			],
			[
				"append adds to a memo",
				"old note",
				{ mode: "append", text: "new" },
				"old note · new",
			],
			[
				"append fills an empty memo",
				null,
				{ mode: "append", text: "new" },
				"new",
			],
			[
				"append skips text already there",
				"old NEW note",
				{ mode: "append", text: "new" },
				"old NEW note",
			],
			[
				"set if empty fills an empty memo",
				" ",
				{ mode: "set_if_empty", text: "new" },
				"new",
			],
			[
				"set if empty keeps a memo",
				"old note",
				{ mode: "set_if_empty", text: "new" },
				"old note",
			],
		])("%s", (_name, memo, setMemo, expected) => {
			const result = evaluateTransactionRules(
				subject({ memo }),
				[rule([statementContains("amzn")], { setMemo })],
				catalog,
			);
			expect(result.after.memo).toBe(expected);
		});
	});

	describe("Hide and review", () => {
		it("sets Hide and Needs Review with a Reviewer, or Reviewed", () => {
			const needsReview = evaluateTransactionRules(
				subject({ reviewStatus: "reviewed" }),
				[
					rule([statementContains("amzn")], {
						setHidden: true,
						setReviewStatus: { status: "needs_review", reviewerId: "editor-1" },
					}),
				],
				catalog,
			);
			expect(needsReview.after).toMatchObject({
				isHidden: true,
				reviewStatus: "needs_review",
				reviewerId: "editor-1",
			});

			const reviewed = evaluateTransactionRules(
				subject({ reviewerId: "editor-1" }),
				[
					rule([statementContains("amzn")], {
						setReviewStatus: { status: "reviewed" },
					}),
				],
				catalog,
			);
			expect(reviewed.after).toMatchObject({
				reviewStatus: "reviewed",
				reviewerId: null,
			});
		});

		it("falls back to Anyone when the Reviewer is no longer an Owner or Editor", () => {
			const result = evaluateTransactionRules(
				subject(),
				[
					rule([statementContains("amzn")], {
						setReviewStatus: { status: "needs_review", reviewerId: "former" },
					}),
				],
				catalog,
			);
			expect(result.after).toMatchObject({
				reviewStatus: "needs_review",
				reviewerId: null,
			});
		});
	});

	describe("Payee fallback", () => {
		it("does not apply when a matched rule set the Category", () => {
			const result = evaluateTransactionRules(
				subject(),
				[
					rule([statementContains("amzn")], {
						setPayeeId: "amazon",
						classification: { type: "setCategory", categoryId: "groceries" },
					}),
				],
				catalog,
			);
			expect(result.after.categoryId).toBe("groceries");
			expect(result.fallback).toEqual({
				status: "skipped",
				reason: "rule_classified",
			});
		});

		it("uses the Payee as it stands after the cascade", () => {
			const result = evaluateTransactionRules(
				subject({ payee: { id: "costco", name: "Costco" } }),
				[rule([statementContains("amzn")], { setPayeeId: "amazon" })],
				catalog,
			);
			expect(result.after.categoryId).toBe("shopping");
			expect(result.fallback).toMatchObject({ payeeId: "amazon" });
		});

		it("applies with no rules at all", () => {
			const result = evaluateTransactionRules(
				subject({ payee: { id: "amazon", name: "Amazon" } }),
				[],
				catalog,
			);
			expect(result.after.categoryId).toBe("shopping");
			expect(result.changed).toBe(true);
		});

		it.each<[string, Partial<RuleSubject>, string]>([
			[
				"the Payee has no category",
				{ payee: { id: "costco", name: "Costco" } },
				"no_auto_category",
			],
			["the Payee is not created yet", {}, "no_payee"],
			[
				"the row is already categorized",
				{ payee: { id: "amazon", name: "Amazon" }, categoryId: "dining" },
				"already_classified",
			],
			[
				"the row is already split",
				{ payee: { id: "amazon", name: "Amazon" }, isSplit: true },
				"already_classified",
			],
		])("skips when %s", (_name, overrides, reason) => {
			const result = evaluateTransactionRules(subject(overrides), [], catalog);
			expect(result.fallback).toEqual({ status: "skipped", reason });
			expect(result.changed).toBe(false);
		});
	});

	describe("guards", () => {
		it.each(["opening", "adjustment"] as const)(
			"never matches %s rows and skips the fallback",
			(entryKind) => {
				const row = subject({
					entryKind,
					payee: { id: "amazon", name: "Amazon" },
				});
				const result = evaluateTransactionRules(
					row,
					[
						rule([statementContains("amzn")], { addTagIds: ["online"] }),
						rule([statementContains("amzn")], {}, { enabled: false }),
					],
					catalog,
				);
				expect(result.after).toEqual(row);
				expect(result.steps.map((s) => s.status)).toEqual([
					"protected_system",
					"protected_system",
				]);
				expect(result.fallback).toEqual({
					status: "skipped",
					reason: "protected_system",
				});
				expect(result.matchedRuleIds).toEqual([]);
			},
		);

		it("skips Set Category on an already-split row but still applies Tags and other actions", () => {
			const result = evaluateTransactionRules(
				subject({ isSplit: true }),
				[
					rule([statementContains("amzn")], {
						setPayeeId: "amazon",
						classification: { type: "setCategory", categoryId: "groceries" },
						addTagIds: ["online"],
						setHidden: true,
					}),
				],
				catalog,
			);
			expect(result.after).toMatchObject({
				categoryId: null,
				payee: { id: "amazon" },
				tagIds: ["online"],
				isHidden: true,
			});
			expect(result.steps[0]).toMatchObject({
				status: "already_split_guarded",
				guards: ["already_split"],
			});
		});
	});

	describe("records missing from the Budget", () => {
		it("skips actions naming a deleted Payee, Category, or Tag", () => {
			const result = evaluateTransactionRules(
				subject(),
				[
					rule([statementContains("amzn")], {
						setPayeeId: "deleted-payee",
						classification: { type: "setCategory", categoryId: "deleted" },
						addTagIds: ["deleted-tag", "online"],
					}),
				],
				catalog,
			);
			expect(result.after).toMatchObject({
				payee: { id: null, name: "AMZN MKTP US*123" },
				categoryId: null,
				tagIds: ["online"],
			});
		});
	});
});

describe("Auto-Split", () => {
	const splitCatalog = createRuleEngineCatalog({
		payees: [
			{ id: "costco", name: "Costco", autoCategoryId: "groceries" },
			{ id: "kirkland", name: "Kirkland", autoCategoryId: null },
		],
		categoryIds: ["groceries", "household", "gas", "shopping"],
		tagIds: ["bulk"],
		reviewerIds: [],
	});
	const costcoRow = (overrides: Partial<RuleSubject> = {}) =>
		subject({
			amount: -1000,
			originalStatement: "COSTCO WHSE #123",
			payee: { id: "costco", name: "Costco" },
			...overrides,
		});
	const thirds: RuleActionsInput = {
		classification: {
			type: "autoSplit",
			mode: "percent",
			lines: [
				{
					categoryId: "groceries",
					share: { type: "percent", basisPoints: 3333 },
				},
				{
					categoryId: "household",
					payeeId: "kirkland",
					memo: "Paper towels",
					tagIds: ["bulk"],
					share: { type: "percent", basisPoints: 3333 },
				},
				{ categoryId: "gas", share: { type: "percent", basisPoints: 3334 } },
			],
		},
	};

	it("runs the worked example: splits by percent, guards a later Set Category, and skips the Payee fallback", () => {
		const rules = [
			rule([statementContains("COSTCO")], thirds),
			rule([statementContains("COSTCO")], {
				classification: { type: "setCategory", categoryId: "shopping" },
			}),
		];

		const result = evaluateTransactionRules(costcoRow(), rules, splitCatalog);

		expect(result.after).toMatchObject({ categoryId: null, isSplit: true });
		expect(result.after.splitLines).toEqual([
			{
				categoryId: "groceries",
				payee: null,
				memo: null,
				tagIds: [],
				amount: -333,
				residual: 0,
			},
			{
				categoryId: "household",
				payee: { id: "kirkland", name: "Kirkland" },
				memo: "Paper towels",
				tagIds: ["bulk"],
				amount: -333,
				residual: 0,
			},
			{
				categoryId: "gas",
				payee: null,
				memo: null,
				tagIds: [],
				amount: -334,
				residual: 1,
			},
		]);
		expect(result.steps.map((step) => step.status)).toEqual([
			"matched",
			"already_split_guarded",
		]);
		expect(result.steps[0].changes).toEqual([
			{ field: "split", before: null, after: result.after.splitLines },
		]);
		expect(result.steps[1]).toMatchObject({
			guards: ["already_split"],
			changes: [],
		});
		expect(result.fallback).toEqual({
			status: "skipped",
			reason: "rule_classified",
		});
	});

	it("never re-splits an already-split row, and a second Auto-Split skips the row it split", () => {
		const already = evaluateTransactionRules(
			costcoRow({ isSplit: true }),
			[rule([statementContains("COSTCO")], { ...thirds, addTagIds: ["bulk"] })],
			splitCatalog,
		);
		expect(already.after).toMatchObject({ isSplit: true, tagIds: ["bulk"] });
		expect(already.after.splitLines).toBeUndefined();
		expect(already.steps[0]).toMatchObject({
			status: "already_split_guarded",
			guards: ["already_split"],
		});

		const twice = evaluateTransactionRules(
			costcoRow(),
			[
				rule([statementContains("COSTCO")], thirds),
				rule([statementContains("COSTCO")], thirds),
			],
			splitCatalog,
		);
		expect(twice.steps.map((step) => step.status)).toEqual([
			"matched",
			"already_split_guarded",
		]);
		expect(twice.after.splitLines?.map((line) => line.amount)).toEqual([
			-333, -333, -334,
		]);
	});

	it("leaves the row alone when the split can't apply, so the Payee fallback still runs", () => {
		const deletedCategory = evaluateTransactionRules(
			costcoRow(),
			[
				rule([statementContains("COSTCO")], {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: "deleted",
								share: { type: "percent", basisPoints: 5000 },
							},
							{
								categoryId: "gas",
								share: { type: "percent", basisPoints: 5000 },
							},
						],
					},
				}),
			],
			splitCatalog,
		);
		const fixedMismatch = evaluateTransactionRules(
			costcoRow({ amount: -1200 }),
			[
				rule([statementContains("COSTCO")], {
					classification: {
						type: "autoSplit",
						mode: "fixed",
						lines: [
							{
								categoryId: "groceries",
								share: { type: "fixed", amount: 600 },
							},
							{ categoryId: "gas", share: { type: "fixed", amount: 400 } },
						],
					},
				}),
			],
			splitCatalog,
		);
		const transfer = evaluateTransactionRules(
			costcoRow({ transferAccountId: "savings" }),
			[rule([statementContains("COSTCO")], thirds)],
			splitCatalog,
		);

		for (const result of [deletedCategory, fixedMismatch]) {
			expect(result.after).toMatchObject({
				isSplit: false,
				categoryId: "groceries",
			});
			expect(result.after.splitLines).toBeUndefined();
			expect(result.steps[0]).toMatchObject({ status: "matched", changes: [] });
			expect(result.fallback.status).toBe("applied");
		}
		expect(transfer.after).toMatchObject({ isSplit: false, categoryId: null });
		expect(transfer.after.splitLines).toBeUndefined();
	});

	it("drops a deleted line Payee or Tag but keeps the line", () => {
		const result = evaluateTransactionRules(
			costcoRow(),
			[
				rule([statementContains("COSTCO")], {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: "groceries",
								payeeId: "deleted-payee",
								tagIds: ["deleted-tag", "bulk"],
								share: { type: "percent", basisPoints: 5000 },
							},
							{
								categoryId: "gas",
								share: { type: "percent", basisPoints: 5000 },
							},
						],
					},
				}),
			],
			splitCatalog,
		);
		expect(result.after.splitLines?.[0]).toMatchObject({
			payee: null,
			tagIds: ["bulk"],
			amount: -500,
		});
	});
});

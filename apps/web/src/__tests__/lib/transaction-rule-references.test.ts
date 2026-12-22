import { describe, expect, it, vi } from "vitest";
import {
	createTransactionRuleInput,
	hasUnresolvedRuleReferences,
	previewTransactionRuleInput,
	type RuleActions,
	type RuleCondition,
	ruleRequiresRepair,
	storedTransactionRuleSchema,
	updateTransactionRuleInput,
} from "@/lib/contracts/transaction-rules";
import {
	listRuleReferences,
	mapRuleReferences,
	pruneLosslessRuleReferences,
	type RuleReferenceKind,
	reconcileDeadRuleReferences,
	UNRESOLVED_RULE_REFERENCES_WARNING,
	withoutRemovedMemberWarningsForRule,
} from "@/lib/transaction-rule-references";

function deadSet(entries: Record<RuleReferenceKind, readonly string[]>) {
	const byKind = new Map(
		(Object.entries(entries) as [RuleReferenceKind, readonly string[]][]).map(
			([kind, ids]) => [kind, new Set(ids)],
		),
	);
	return ({ kind, id }: { kind: RuleReferenceKind; id: string }) =>
		byKind.get(kind)?.has(id) ?? false;
}

describe("pruneLosslessRuleReferences", () => {
	it("strips dead IDs from lossless criteria, removeTagIds, and Auto-Split optional fields", () => {
		const conditions: RuleCondition[] = [
			{
				field: "payee",
				enabled: true,
				operator: "is",
				payeeIds: ["dead-payee", "live-payee"],
			},
			{
				field: "account",
				enabled: false,
				operator: "is",
				accountIds: ["live-account", "dead-account"],
			},
			{
				field: "category",
				enabled: true,
				operator: "is",
				categoryIds: ["dead-cat-1", "live-cat", "dead-cat-2"],
			},
			{
				field: "tags",
				enabled: true,
				operator: "has_any",
				tagIds: ["dead-tag", "live-tag"],
			},
		];
		const actions: RuleActions = {
			classification: {
				type: "autoSplit",
				mode: "percent",
				lines: [
					{
						categoryId: "live-cat",
						payeeId: "dead-payee",
						memo: "First",
						tagIds: ["dead-tag", "live-tag"],
						share: { type: "percent", basisPoints: 6000 },
					},
					{
						categoryId: "live-cat",
						payeeId: "live-payee",
						memo: null,
						tagIds: ["dead-tag"],
						share: { type: "percent", basisPoints: 4000 },
					},
				],
			},
			addTagIds: ["live-tag"],
			removeTagIds: ["dead-tag"],
		};

		const result = pruneLosslessRuleReferences(
			{ conditions, actions },
			deadSet({
				payee: ["dead-payee"],
				account: ["dead-account"],
				category: ["dead-cat-1", "dead-cat-2"],
				tag: ["dead-tag"],
				goal: ["dead-goal"],
				reviewer: [],
				memberAttribution: [],
			}),
		);

		expect(result).toEqual({
			changed: true,
			conditions: [
				{
					field: "payee",
					enabled: true,
					operator: "is",
					payeeIds: ["live-payee"],
				},
				{
					field: "account",
					enabled: false,
					operator: "is",
					accountIds: ["live-account"],
				},
				{
					field: "category",
					enabled: true,
					operator: "is",
					categoryIds: ["live-cat"],
				},
				{
					field: "tags",
					enabled: true,
					operator: "has_any",
					tagIds: ["live-tag"],
				},
			],
			actions: {
				classification: {
					type: "autoSplit",
					mode: "percent",
					lines: [
						{
							categoryId: "live-cat",
							payeeId: null,
							memo: "First",
							tagIds: ["live-tag"],
							share: { type: "percent", basisPoints: 6000 },
						},
						{
							categoryId: "live-cat",
							payeeId: "live-payee",
							memo: null,
							tagIds: [],
							share: { type: "percent", basisPoints: 4000 },
						},
					],
				},
				addTagIds: ["live-tag"],
				removeTagIds: [],
			},
		});
	});

	it("leaves widening criteria, emptied is/has_any criteria, addTagIds, and primary classification targets untouched", () => {
		const conditions: RuleCondition[] = [
			{
				field: "category",
				enabled: true,
				operator: "is",
				categoryIds: ["dead-cat-1", "dead-cat-2"],
			},
			{
				field: "category",
				enabled: true,
				operator: "is_not",
				categoryIds: ["dead-cat-1", "live-cat"],
			},
			{
				field: "tags",
				enabled: true,
				operator: "has_any",
				tagIds: ["dead-tag"],
			},
			{
				field: "tags",
				enabled: true,
				operator: "has_none",
				tagIds: ["dead-tag", "live-tag"],
			},
			{
				field: "tags",
				enabled: true,
				operator: "has_all",
				tagIds: ["dead-tag", "live-tag"],
			},
		];
		const actions: RuleActions = {
			setPayeeId: "dead-payee",
			classification: {
				type: "autoSplit",
				mode: "percent",
				lines: [
					{
						categoryId: "dead-cat-1",
						payeeId: null,
						memo: null,
						tagIds: [],
						share: { type: "percent", basisPoints: 5000 },
					},
					{
						categoryId: "live-cat",
						payeeId: null,
						memo: null,
						tagIds: [],
						share: { type: "percent", basisPoints: 5000 },
					},
				],
			},
			addTagIds: ["dead-tag", "live-tag"],
			removeTagIds: [],
		};

		const result = pruneLosslessRuleReferences(
			{ conditions, actions },
			deadSet({
				payee: ["dead-payee"],
				account: ["dead-account"],
				category: ["dead-cat-1", "dead-cat-2"],
				tag: ["dead-tag"],
				goal: ["dead-goal"],
				reviewer: [],
				memberAttribution: [],
			}),
		);

		expect(result).toEqual({
			changed: false,
			conditions,
			actions,
		});
	});
});

describe("stored vs authoring rule schemas and hasUnresolvedRuleReferences", () => {
	const unresolvedConditionCases: Array<[string, RuleCondition]> = [
		[
			"empty payeeIds",
			{ field: "payee", enabled: true, operator: "is_not", payeeIds: [] },
		],
		[
			"empty accountIds",
			{ field: "account", enabled: true, operator: "is", accountIds: [] },
		],
		[
			"empty categoryIds",
			{ field: "category", enabled: true, operator: "is_not", categoryIds: [] },
		],
		[
			"empty tagIds",
			{ field: "tags", enabled: false, operator: "has_none", tagIds: [] },
		],
		[
			"empty userIds",
			{
				field: "memberAttribution",
				enabled: true,
				operator: "is",
				userIds: [],
			},
		],
	];

	const validCondition: RuleCondition = {
		field: "originalStatement",
		enabled: true,
		operator: "contains",
		value: "COSTCO",
	};
	const emptyActions: RuleActions = {
		classification: { type: "unchanged" },
		addTagIds: [],
		removeTagIds: [],
	};
	const unresolvedSplitActions: RuleActions = {
		classification: {
			type: "autoSplit",
			mode: "percent",
			lines: [
				{
					categoryId: "",
					payeeId: null,
					memo: null,
					tagIds: [],
					share: { type: "percent", basisPoints: 5000 },
				},
				{
					categoryId: "cat-groceries",
					payeeId: null,
					memo: null,
					tagIds: [],
					share: { type: "percent", basisPoints: 5000 },
				},
			],
		},
		addTagIds: [],
		removeTagIds: [],
	};

	it.each(unresolvedConditionCases)(
		"detects %s as unresolved and permits it only when disabled and warned",
		(_label, condition) => {
			const rule = {
				name: "Broken",
				enabled: false,
				stopProcessing: false,
				conditions: [condition],
				actions: emptyActions,
				hasWarning: true,
				warningMessage: "Referenced row was deleted.",
			};

			expect(hasUnresolvedRuleReferences(rule)).toBe(true);
			expect(storedTransactionRuleSchema.safeParse(rule).success).toBe(true);
			expect(
				storedTransactionRuleSchema.safeParse({ ...rule, enabled: true })
					.success,
			).toBe(false);
			expect(
				storedTransactionRuleSchema.safeParse({ ...rule, hasWarning: false })
					.success,
			).toBe(false);
			expect(createTransactionRuleInput.safeParse(rule).success).toBe(false);
			expect(
				updateTransactionRuleInput.safeParse({ conditions: [condition] })
					.success,
			).toBe(false);
			expect(
				previewTransactionRuleInput.safeParse({ rule, position: 0 }).success,
			).toBe(false);
		},
	);

	it("detects blank Auto-Split line categoryId as unresolved and rejects it in authoring schemas", () => {
		const rule = {
			name: "Broken split",
			enabled: false,
			stopProcessing: false,
			conditions: [validCondition],
			actions: unresolvedSplitActions,
			hasWarning: true,
			warningMessage: 'Category "Dining" was deleted.',
		};

		expect(hasUnresolvedRuleReferences(rule)).toBe(true);
		expect(storedTransactionRuleSchema.safeParse(rule).success).toBe(true);
		expect(
			storedTransactionRuleSchema.safeParse({ ...rule, enabled: true }).success,
		).toBe(false);
		expect(
			storedTransactionRuleSchema.safeParse({ ...rule, hasWarning: false })
				.success,
		).toBe(false);
		expect(createTransactionRuleInput.safeParse(rule).success).toBe(false);
		expect(
			updateTransactionRuleInput.safeParse({ actions: unresolvedSplitActions })
				.success,
		).toBe(false);
		expect(
			previewTransactionRuleInput.safeParse({ rule, position: 0 }).success,
		).toBe(false);
	});

	it("returns false from hasUnresolvedRuleReferences when all references are populated", () => {
		expect(
			hasUnresolvedRuleReferences({
				conditions: [
					{
						field: "category",
						enabled: true,
						operator: "is_not",
						categoryIds: ["cat-1"],
					},
				],
				actions: {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: "cat-1",
								payeeId: null,
								memo: null,
								tagIds: [],
								share: { type: "percent", basisPoints: 5000 },
							},
							{
								categoryId: "cat-2",
								payeeId: null,
								memo: null,
								tagIds: [],
								share: { type: "percent", basisPoints: 5000 },
							},
						],
					},
					addTagIds: [],
					removeTagIds: [],
				},
			}),
		).toBe(false);
	});
});

describe("listRuleReferences and mapRuleReferences with unresolved blank slots", () => {
	const unresolvedRule = {
		conditions: [
			{
				field: "category" as const,
				enabled: true,
				operator: "is_not" as const,
				categoryIds: [] as string[],
			},
			{
				field: "tags" as const,
				enabled: true,
				operator: "has_all" as const,
				tagIds: ["tag-1"],
			},
		],
		actions: {
			classification: {
				type: "autoSplit" as const,
				mode: "percent" as const,
				lines: [
					{
						categoryId: "",
						payeeId: null,
						memo: null,
						tagIds: [],
						share: { type: "percent" as const, basisPoints: 5000 },
					},
					{
						categoryId: "cat-groceries",
						payeeId: null,
						memo: null,
						tagIds: [],
						share: { type: "percent" as const, basisPoints: 5000 },
					},
				],
			},
			addTagIds: [],
			removeTagIds: [],
		},
	};

	it("omits blank Auto-Split categoryId from listRuleReferences", () => {
		expect(listRuleReferences(unresolvedRule)).toEqual([
			{ kind: "tag", id: "tag-1", site: "condition" },
			{ kind: "category", id: "cat-groceries", site: "splitLine" },
		]);
	});

	it("preserves empty criterion rows and blank Auto-Split categoryId without calling mapper with empty string", () => {
		const mapper = vi.fn(({ id }: { id: string }) => `mapped-${id}`);
		const mapped = mapRuleReferences(unresolvedRule, mapper);

		expect(mapper).toHaveBeenCalledTimes(2);
		expect(mapper).not.toHaveBeenCalledWith(
			expect.objectContaining({ id: "" }),
		);
		expect(mapped.conditions).toEqual([
			{
				field: "category",
				enabled: true,
				operator: "is_not",
				categoryIds: [],
			},
			{
				field: "tags",
				enabled: true,
				operator: "has_all",
				tagIds: ["mapped-tag-1"],
			},
		]);
		expect(mapped.actions.classification).toEqual({
			type: "autoSplit",
			mode: "percent",
			lines: [
				{
					categoryId: "",
					payeeId: null,
					memo: null,
					tagIds: [],
					share: { type: "percent", basisPoints: 5000 },
				},
				{
					categoryId: "mapped-cat-groceries",
					payeeId: null,
					memo: null,
					tagIds: [],
					share: { type: "percent", basisPoints: 5000 },
				},
			],
		});
	});
});

describe("reconcileDeadRuleReferences", () => {
	it("converts non-lossless dead references to unresolved slots while silently pruning lossless ones", () => {
		const result = reconcileDeadRuleReferences(
			{
				conditions: [
					{
						field: "payee",
						enabled: true,
						operator: "is",
						payeeIds: ["live-payee", "dead-payee"],
					},
					{
						field: "category",
						enabled: true,
						operator: "is_not",
						categoryIds: ["dead-cat"],
					},
					{
						field: "tags",
						enabled: true,
						operator: "has_any",
						tagIds: ["dead-tag"],
					},
				],
				actions: {
					setPayeeId: "dead-payee",
					linkGoalId: "dead-goal",
					goalLinkKind: "contribution",
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: "dead-cat",
								payeeId: "dead-payee",
								memo: null,
								tagIds: ["dead-tag"],
								share: { type: "percent", basisPoints: 5000 },
							},
							{
								categoryId: "live-cat",
								payeeId: null,
								memo: null,
								tagIds: [],
								share: { type: "percent", basisPoints: 5000 },
							},
						],
					},
					addTagIds: ["live-tag", "dead-tag"],
					removeTagIds: ["dead-tag"],
				},
			},
			deadSet({
				payee: ["dead-payee"],
				account: [],
				category: ["dead-cat"],
				tag: ["dead-tag"],
				goal: ["dead-goal"],
				reviewer: [],
				memberAttribution: [],
			}),
		);

		expect(result.changed).toBe(true);
		expect(result.nonLosslessDead).toEqual([
			{ kind: "category", id: "dead-cat", site: "condition" },
			{ kind: "tag", id: "dead-tag", site: "condition" },
			{ kind: "payee", id: "dead-payee", site: "action" },
			{ kind: "goal", id: "dead-goal", site: "action" },
			{ kind: "category", id: "dead-cat", site: "splitLine" },
			{ kind: "tag", id: "dead-tag", site: "action" },
		]);
		expect(result.conditions).toEqual([
			{
				field: "payee",
				enabled: true,
				operator: "is",
				payeeIds: ["live-payee"],
			},
			{
				field: "category",
				enabled: true,
				operator: "is_not",
				categoryIds: [],
			},
			{
				field: "tags",
				enabled: true,
				operator: "has_any",
				tagIds: [],
			},
		]);
		expect(result.actions).toEqual({
			classification: {
				type: "autoSplit",
				mode: "percent",
				lines: [
					{
						categoryId: "",
						payeeId: null,
						memo: null,
						tagIds: [],
						share: { type: "percent", basisPoints: 5000 },
					},
					{
						categoryId: "live-cat",
						payeeId: null,
						memo: null,
						tagIds: [],
						share: { type: "percent", basisPoints: 5000 },
					},
				],
			},
			addTagIds: ["live-tag"],
			removeTagIds: [],
		});
	});
});

describe("ruleRequiresRepair and withoutRemovedMemberWarningsForRule", () => {
	const healthyRule = {
		enabled: true,
		hasWarning: false,
		conditions: [
			{
				field: "category" as const,
				enabled: true,
				operator: "is" as const,
				categoryIds: ["cat-1"],
			},
		],
		actions: {
			classification: { type: "unchanged" as const },
			addTagIds: [],
			removeTagIds: [],
		},
	};
	const unresolvedRule = {
		...healthyRule,
		enabled: false,
		hasWarning: true,
		conditions: [
			{
				field: "category" as const,
				enabled: true,
				operator: "is_not" as const,
				categoryIds: [],
			},
		],
	};

	it("identifies rules requiring repair via ruleRequiresRepair", () => {
		expect(ruleRequiresRepair(healthyRule)).toBe(false);
		expect(ruleRequiresRepair({ ...healthyRule, enabled: false })).toBe(false);
		expect(ruleRequiresRepair({ ...healthyRule, hasWarning: true })).toBe(
			false,
		);
		expect(
			ruleRequiresRepair({ ...healthyRule, enabled: false, hasWarning: true }),
		).toBe(true);
		expect(ruleRequiresRepair(unresolvedRule)).toBe(true);
		expect(
			ruleRequiresRepair({
				...unresolvedRule,
				enabled: true,
				hasWarning: false,
			}),
		).toBe(true);
	});

	it("preserves hasWarning with an explanatory message when stripping removed-member text leaves an unresolved rule blank", () => {
		expect(
			withoutRemovedMemberWarningsForRule(
				{
					hasWarning: true,
					warningMessage: 'Member "Alex" was removed from this Budget.',
				},
				unresolvedRule,
			),
		).toEqual({
			hasWarning: true,
			warningMessage: UNRESOLVED_RULE_REFERENCES_WARNING,
		});

		expect(
			withoutRemovedMemberWarningsForRule(
				{
					hasWarning: true,
					warningMessage: 'Member "Alex" was removed from this Budget.',
				},
				healthyRule,
			),
		).toEqual({
			hasWarning: false,
			warningMessage: null,
		});
	});
});

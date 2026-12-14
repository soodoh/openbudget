import { describe, expect, it } from "vitest";
import type {
	RuleActions,
	RuleCondition,
} from "@/lib/contracts/transaction-rules";
import {
	pruneLosslessRuleReferences,
	type RuleReferenceKind,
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

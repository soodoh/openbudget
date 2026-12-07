import { describe, expect, it } from "vitest";
import {
	quickRuleDraft,
	quickRuleSource,
	suggestStatementToken,
} from "@/components/rules/quick-rule-draft";
import type { TransactionDto } from "@/lib/contracts/ledger";

const imported: TransactionDto = {
	id: "tx-blue-bottle",
	accountId: "acc-checking",
	accountName: "Checking",
	date: "2026-04-23",
	amount: -575,
	payeeId: "p-raw",
	payeeName: "SQ *BLUE BOTTLE 0423",
	categoryId: null,
	categoryName: null,
	memo: null,
	originalStatement: "SQ *BLUE BOTTLE 0423",
	cleared: false,
	reconciled: false,
	reviewStatus: "needs_review",
	reviewerId: null,
	reviewNote: null,
	isHidden: false,
	transferTransactionId: null,
	scheduledTransactionId: null,
	importId: "csv:1",
	entryKind: "normal",
	tags: [],
	splits: [],
};

const renamed: TransactionDto = {
	...imported,
	payeeId: "p-blue-bottle",
	payeeName: "Blue Bottle Coffee",
};

describe("suggestStatementToken", () => {
	it.each([
		["SQ *BLUE BOTTLE 0423", "SQ *BLUE BOTTLE"],
		["SQ *BLUE BOTTLE #88", "SQ *BLUE BOTTLE"],
		["AMZN MKTP US*2R4K9", "AMZN MKTP US"],
		["NETFLIX.COM", "NETFLIX.COM"],
		["12345", "12345"],
	])("suggests %s → %s", (statement, token) => {
		expect(suggestStatementToken(statement)).toBe(token);
	});
});

describe("quickRuleSource", () => {
	it("offers a Quick Rule after renaming the Payee on an imported row", () => {
		expect(quickRuleSource(imported, renamed)).toEqual({
			transactionId: "tx-blue-bottle",
			originalStatement: "SQ *BLUE BOTTLE 0423",
			payee: { id: "p-blue-bottle", name: "Blue Bottle Coffee" },
		});
	});

	it("offers each edited field that a rule can apply", () => {
		const source = quickRuleSource(imported, {
			...imported,
			categoryId: "c-coffee",
			categoryName: "Coffee",
			memo: "Morning latte",
			tags: [
				{
					id: "t-coffee",
					name: "Coffee Runs",
					color: "orange",
					isArchived: false,
				},
			],
		});
		expect(source).toEqual({
			transactionId: "tx-blue-bottle",
			originalStatement: "SQ *BLUE BOTTLE 0423",
			category: { id: "c-coffee", name: "Coffee" },
			memo: "Morning latte",
			tags: [
				{
					id: "t-coffee",
					name: "Coffee Runs",
					color: "orange",
					isArchived: false,
				},
			],
		});
	});

	it("offers nothing for a row without an Original Statement", () => {
		const manual = { ...imported, originalStatement: null };
		expect(
			quickRuleSource(manual, { ...renamed, originalStatement: null }),
		).toBe(null);
	});

	it("offers nothing when no rule-applicable field changed", () => {
		expect(quickRuleSource(imported, { ...imported, date: "2026-04-24" })).toBe(
			null,
		);
		expect(
			quickRuleSource(imported, {
				...imported,
				payeeId: null,
				payeeName: null,
			}),
		).toBe(null);
	});
});

describe("quickRuleDraft", () => {
	it("matches the statement text and applies the chosen fields", () => {
		const source = {
			transactionId: "tx-blue-bottle",
			originalStatement: "SQ *BLUE BOTTLE 0423",
			payee: { id: "p-blue-bottle", name: "Blue Bottle Coffee" },
			category: { id: "c-coffee", name: "Coffee" },
			memo: "Morning latte",
			tags: [
				{
					id: "t-coffee",
					name: "Coffee Runs",
					color: "orange" as const,
					isArchived: false,
				},
			],
		};
		expect(
			quickRuleDraft(source, {
				statementText: " SQ *BLUE BOTTLE ",
				apply: { payee: true, category: true, tags: true, memo: false },
			}),
		).toEqual({
			name: "Quick Rule: SQ *BLUE BOTTLE",
			enabled: true,
			stopProcessing: false,
			conditions: [
				{
					field: "originalStatement",
					enabled: true,
					operator: "contains",
					value: "SQ *BLUE BOTTLE",
				},
			],
			actions: {
				setPayeeId: "p-blue-bottle",
				classification: { type: "setCategory", categoryId: "c-coffee" },
				addTagIds: ["t-coffee"],
				removeTagIds: [],
			},
		});
	});
});

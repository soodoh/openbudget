import { describe, expect, it } from "vitest";
import type { TransactionDto } from "@/lib/contracts/ledger";
import {
	advanceQuickReview,
	currentCard,
	groupReviewRows,
	quickReviewCommand,
	reviewerScopeToTab,
	reviewQueueFilter,
	startQuickReview,
	tabToReviewerScope,
	undoQuickReview,
} from "@/lib/review-queue";

function row(id: string, extra: Partial<TransactionDto> = {}): TransactionDto {
	return {
		id,
		accountId: "a",
		accountName: "Checking",
		date: "2026-01-01",
		amount: -100,
		payeeId: null,
		payeeName: null,
		categoryId: "c",
		categoryName: "Food",
		memo: null,
		originalStatement: null,
		cleared: true,
		reconciled: false,
		reviewStatus: "needs_review",
		reviewerId: null,
		reviewNote: null,
		isHidden: false,
		transferTransactionId: null,
		scheduledTransactionId: null,
		importId: null,
		entryKind: "normal",
		tags: [],
		splits: [],
		...extra,
	};
}

describe("reviewQueueFilter", () => {
	it("maps each Reviewer tab to a Needs Review filter", () => {
		expect(reviewQueueFilter({ kind: "me" }, "ana")).toEqual({
			reviewStatus: "needs_review",
			isHidden: false,
			reviewerId: "ana",
		});
		expect(reviewQueueFilter({ kind: "anyone" }, "ana").reviewerId).toBe(
			"none",
		);
		expect(
			reviewQueueFilter({ kind: "member", userId: "bo" }, "ana").reviewerId,
		).toBe("bo");
		expect(reviewQueueFilter({ kind: "all" }, "ana")).toEqual({
			reviewStatus: "needs_review",
			isHidden: false,
		});
		expect(
			tabToReviewerScope(reviewerScopeToTab({ kind: "member", userId: "bo" })),
		).toEqual({
			kind: "member",
			userId: "bo",
		});
	});
});

describe("groupReviewRows", () => {
	const rows = [
		row("plain"),
		row("uncat", { categoryId: null }),
		row("matched", { matchState: "matched", payeeId: "p1", payeeName: "Cafe" }),
		row("transfer", { categoryId: null, transferTransactionId: "t" }),
		row("cafe2", { payeeId: "p1", payeeName: "Cafe" }),
		row("shop", { payeeId: "p2", payeeName: "Shop" }),
		row("split", {
			categoryId: null,
			splits: [
				{
					id: "s",
					transactionId: "split",
					payeeId: null,
					transferTransactionId: null,
					transferAccountId: null,
					categoryId: "c",
					categoryName: "Food",
					amount: -100,
					memo: null,
					tags: [],
				},
			],
		}),
	];
	const ids = (groups: ReturnType<typeof groupReviewRows>) =>
		groups.map((group) => group.rows.map((r) => r.id));

	it("keeps everything in one group by default", () => {
		expect(ids(groupReviewRows(rows, "none"))).toEqual([rows.map((r) => r.id)]);
		expect(groupReviewRows([], "none")).toEqual([]);
	});

	it("keeps uncategorized rows apart from transfers, splits, and Tracking Accounts", () => {
		expect(ids(groupReviewRows(rows, "uncategorized"))).toEqual([["uncat"]]);
		const withTracking = [
			...rows,
			row("tracking-row", { accountId: "track", categoryId: null }),
		];
		expect(
			ids(
				groupReviewRows(withTracking, "uncategorized", [
					{ id: "a", onBudget: true },
					{ id: "track", onBudget: false },
				]),
			),
		).toEqual([["uncat"]]);
	});

	it("groups matched imports and transfers", () => {
		expect(ids(groupReviewRows(rows, "matched"))).toEqual([["matched"]]);
		expect(ids(groupReviewRows(rows, "transfers"))).toEqual([["transfer"]]);
	});

	it("groups by Payee, biggest group first", () => {
		const groups = groupReviewRows(rows, "payee");
		expect(groups.map((group) => [group.label, group.rows.length])).toEqual([
			["No payee", 4],
			["Cafe", 2],
			["Shop", 1],
		]);
		expect(groups[1].rows.map((r) => r.id)).toEqual(["matched", "cafe2"]);
	});

	it("returns no group when nothing qualifies", () => {
		expect(groupReviewRows([row("a")], "transfers")).toEqual([]);
	});
});

describe("quick review", () => {
	const cards = [
		row("one", { reviewNote: "ask Bo", reviewerId: "ana" }),
		row("two"),
		row("three"),
	];

	it("starts on the first card", () => {
		expect(currentCard(startQuickReview(cards))?.id).toBe("one");
		expect(currentCard(startQuickReview([]))).toBeNull();
	});

	it("marks reviewed with a bulk command and moves on", () => {
		const state = startQuickReview(cards);
		expect(quickReviewCommand(state, "mark_reviewed")).toEqual({
			transactionIds: ["one"],
			action: "set_review_status",
			reviewStatus: "reviewed",
		});
		expect(currentCard(advanceQuickReview(state, "mark_reviewed"))?.id).toBe(
			"two",
		);
	});

	it("skips without a server call", () => {
		const state = startQuickReview(cards);
		expect(quickReviewCommand(state, "skip")).toBeNull();
		expect(currentCard(advanceQuickReview(state, "skip"))?.id).toBe("two");
	});

	it("reassigns to a member or back to Anyone", () => {
		const state = startQuickReview(cards);
		expect(quickReviewCommand(state, "reassign", "bo")).toMatchObject({
			action: "set_reviewer",
			reviewerId: "bo",
		});
		expect(quickReviewCommand(state, "reassign", null)).toMatchObject({
			reviewerId: null,
		});
	});

	it("undoes Mark Reviewed by restoring Needs Review and the note", () => {
		const reviewed = advanceQuickReview(
			startQuickReview(cards),
			"mark_reviewed",
		);
		const { state, revert } = undoQuickReview(reviewed);
		expect(revert).toEqual({
			transactionIds: ["one"],
			action: "set_review_status",
			reviewStatus: "needs_review",
			reviewNote: "ask Bo",
		});
		expect(currentCard(state)?.id).toBe("one");
		expect(state.history).toEqual([]);
	});

	it("undoes a reassignment by restoring the old Reviewer", () => {
		const moved = advanceQuickReview(startQuickReview(cards), "reassign");
		expect(undoQuickReview(moved).revert).toEqual({
			transactionIds: ["one"],
			action: "set_reviewer",
			reviewerId: "ana",
		});
	});

	it("undoes a skip by stepping back, with no server call", () => {
		const skipped = advanceQuickReview(startQuickReview(cards), "skip");
		const { state, revert } = undoQuickReview(skipped);
		expect(revert).toBeNull();
		expect(currentCard(state)?.id).toBe("one");
	});

	it("undoes several steps in reverse order and stops at the start", () => {
		let state = startQuickReview(cards);
		state = advanceQuickReview(state, "mark_reviewed");
		state = advanceQuickReview(state, "skip");
		const first = undoQuickReview(state);
		expect(currentCard(first.state)?.id).toBe("two");
		const second = undoQuickReview(first.state);
		expect(currentCard(second.state)?.id).toBe("one");
		expect(undoQuickReview(second.state)).toEqual({
			state: second.state,
			revert: null,
		});
	});

	it("does nothing once every card is done", () => {
		const done = advanceQuickReview(startQuickReview([row("only")]), "skip");
		expect(currentCard(done)).toBeNull();
		expect(advanceQuickReview(done, "mark_reviewed")).toBe(done);
		expect(quickReviewCommand(done, "mark_reviewed")).toBeNull();
	});
});

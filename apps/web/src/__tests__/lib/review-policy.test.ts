import { describe, expect, it } from "vitest";
import {
	decideNewRowReview,
	type ReviewOrigin,
	type ReviewPolicy,
} from "@/lib/services/review-policy";

const defaults: ReviewPolicy = {
	autoFlagImported: true,
	autoFlagScheduled: true,
	autoFlagUncategorized: true,
	autoAssignReviewerFromAttribution: false,
};

const decide = (
	origin: ReviewOrigin,
	uncategorized: boolean,
	policy: Partial<ReviewPolicy> = {},
	attributedReviewerId: string | null = null,
) =>
	decideNewRowReview(
		{ ...defaults, ...policy },
		{ origin, uncategorized, attributedReviewerId },
	).reviewStatus;

describe("decideNewRowReview", () => {
	it("flags imports, scheduled posts and uncategorized rows by default", () => {
		expect(decide("imported", false)).toBe("needs_review");
		expect(decide("scheduled", false)).toBe("needs_review");
		expect(decide("manual", true)).toBe("needs_review");
	});

	it("keeps a categorized manual entry reviewed", () => {
		expect(decide("manual", false)).toBe("reviewed");
	});

	it("honors each preference independently", () => {
		expect(decide("imported", false, { autoFlagImported: false })).toBe(
			"reviewed",
		);
		expect(decide("scheduled", false, { autoFlagScheduled: false })).toBe(
			"reviewed",
		);
		expect(decide("manual", true, { autoFlagUncategorized: false })).toBe(
			"reviewed",
		);
		// Turning one preference off never turns another off.
		expect(decide("imported", false, { autoFlagScheduled: false })).toBe(
			"needs_review",
		);
		expect(decide("scheduled", false, { autoFlagImported: false })).toBe(
			"needs_review",
		);
	});

	it("flags an uncategorized import even when import flagging is off", () => {
		const off = { autoFlagImported: false, autoFlagScheduled: false };
		expect(decide("imported", true, off)).toBe("needs_review");
		expect(decide("scheduled", true, off)).toBe("needs_review");
		expect(
			decide("imported", true, { ...off, autoFlagUncategorized: false }),
		).toBe("reviewed");
	});

	it("assigns the attributed Reviewer only when opted in and the row is flagged", () => {
		const optIn = { autoAssignReviewerFromAttribution: true };
		expect(
			decideNewRowReview(
				{ ...defaults, ...optIn },
				{
					origin: "imported",
					uncategorized: false,
					attributedReviewerId: "bo",
				},
			),
		).toEqual({ reviewStatus: "needs_review", reviewerId: "bo" });
		expect(
			decideNewRowReview(
				{ ...defaults, ...optIn },
				{
					origin: "imported",
					uncategorized: false,
					attributedReviewerId: null,
				},
			).reviewerId,
		).toBeNull();
		// Off by default.
		expect(
			decideNewRowReview(defaults, {
				origin: "imported",
				uncategorized: false,
				attributedReviewerId: "bo",
			}).reviewerId,
		).toBeNull();
		// A row that is not flagged never takes a Reviewer.
		expect(
			decideNewRowReview(
				{ ...defaults, ...optIn },
				{ origin: "manual", uncategorized: false, attributedReviewerId: "bo" },
			),
		).toEqual({ reviewStatus: "reviewed", reviewerId: null });
	});
});

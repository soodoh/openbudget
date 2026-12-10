import { describe, expect, it } from "vitest";
import { occurrenceLinkProblem } from "@/lib/contracts/recurring";

describe("occurrenceLinkProblem", () => {
	it("accepts a transaction no schedule posted and no other Link holds", () => {
		expect(
			occurrenceLinkProblem({
				postedFromSchedule: false,
				heldByAnotherLink: false,
			}),
		).toBeNull();
	});

	it("refuses a transaction posted from a Scheduled Transaction", () => {
		expect(
			occurrenceLinkProblem({
				postedFromSchedule: true,
				heldByAnotherLink: false,
			}),
		).toContain("posted from a Scheduled Transaction");
	});

	it("refuses a transaction another occurrence's Link holds", () => {
		expect(
			occurrenceLinkProblem({
				postedFromSchedule: false,
				heldByAnotherLink: true,
			}),
		).toContain("another occurrence's Link");
	});
});

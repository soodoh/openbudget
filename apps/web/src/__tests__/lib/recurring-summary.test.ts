import { describe, expect, it } from "vitest";
import {
	filterRecurringOccurrences,
	type RecurringOccurrenceDto,
	recurringOccurrenceType,
	summarizeRecurringOccurrences,
} from "@/lib/contracts/recurring";

function occurrence(
	overrides: Partial<RecurringOccurrenceDto>,
): RecurringOccurrenceDto {
	return {
		scheduleId: "schedule",
		dueDate: "2026-03-03",
		scheduleStatus: "active",
		accountName: "Checking",
		transferAccountName: null,
		payeeName: "Payee",
		categoryName: null,
		cannotPost: false,
		needsCategory: false,
		expectedAmount: -100,
		status: "upcoming",
		override: null,
		awaitingConfirmation: false,
		delta: null,
		resolution: null,
		...overrides,
	};
}

describe("recurringOccurrenceType", () => {
	it.each([
		[{ expectedAmount: -100, transferAccountName: null }, "expense"],
		[{ expectedAmount: 100, transferAccountName: null }, "income"],
		[{ expectedAmount: 0, transferAccountName: null }, "income"],
		[{ expectedAmount: -100, transferAccountName: "Savings" }, "transfer"],
		[{ expectedAmount: 100, transferAccountName: "Savings" }, "transfer"],
	] as const)("classifies %j as %s", (input, expected) => {
		expect(recurringOccurrenceType(input)).toBe(expected);
	});
});

describe("summarizeRecurringOccurrences", () => {
	it("counts both Paid states as Paid and awaiting confirmation as Upcoming", () => {
		expect(
			summarizeRecurringOccurrences([
				occurrence({ status: "paid_as_expected", expectedAmount: -100 }),
				occurrence({
					status: "paid_amount_changed",
					expectedAmount: -200,
					delta: -50,
				}),
				occurrence({ status: "upcoming", awaitingConfirmation: true }),
				occurrence({ status: "upcoming", expectedAmount: 1_000 }),
				occurrence({ status: "missed", expectedAmount: -300 }),
			]),
		).toEqual({ upcoming: 2, paid: 2, missed: 1, net: 300 });
	});

	it("leaves a Skipped occurrence out of every count and the net", () => {
		expect(
			summarizeRecurringOccurrences([
				occurrence({ status: "missed", expectedAmount: -300 }),
				occurrence({ status: "skipped", expectedAmount: -4_000 }),
			]),
		).toEqual({ upcoming: 0, paid: 0, missed: 1, net: -300 });
	});

	it("is all zero for no occurrences", () => {
		expect(summarizeRecurringOccurrences([])).toEqual({
			upcoming: 0,
			paid: 0,
			missed: 0,
			net: 0,
		});
	});
});

describe("filterRecurringOccurrences", () => {
	const bill = occurrence({ scheduleId: "bill", expectedAmount: -100 });
	const pay = occurrence({ scheduleId: "pay", expectedAmount: 100 });
	const move = occurrence({
		scheduleId: "move",
		expectedAmount: -100,
		transferAccountName: "Savings",
	});
	const all = [bill, pay, move];

	it.each([
		["all", ["bill", "pay", "move"]],
		["expense", ["bill"]],
		["income", ["pay"]],
		["transfer", ["move"]],
	] as const)("filters by %s", (filter, ids) => {
		expect(
			filterRecurringOccurrences(all, filter).map((o) => o.scheduleId),
		).toEqual(ids);
	});
});

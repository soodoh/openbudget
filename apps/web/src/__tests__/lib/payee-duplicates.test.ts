import { describe, expect, it } from "vitest";
import {
	groupDuplicatePayees,
	normalizePayeeStem,
} from "@/lib/payee-duplicates";

const payee = (id: string, name: string) => ({ id, name });

const names = (groups: ReturnType<typeof groupDuplicatePayees>) =>
	groups.map((group) => group.payees.map(({ name }) => name));

describe("groupDuplicatePayees", () => {
	it.each([
		["STARBUCKS #1234", "Starbucks"],
		["TRADER JOE'S 042", "Trader Joe's"],
		["Acme Inc.", "ACME"],
	])("groups %s with %s", (variant, canonical) => {
		const groups = groupDuplicatePayees([
			payee("a", variant),
			payee("b", canonical),
		]);

		expect(names(groups)).toHaveLength(1);
		expect(new Set(names(groups)[0])).toEqual(new Set([variant, canonical]));
	});

	it.each([
		["Target", "Targeted Ads"],
		["Shell", "Shell Beach Cafe"],
	])("does not group %s with %s", (a, b) => {
		expect(groupDuplicatePayees([payee("a", a), payee("b", b)])).toEqual([]);
	});

	it("strips stacked suffixes and store numbers but never down to nothing", () => {
		expect(normalizePayeeStem("Acme Corp. #12 0042")).toBe("acme");
		expect(normalizePayeeStem("“Trader Joe’s”")).toBe("trader joes");
		expect(normalizePayeeStem("76")).toBe("76");
		expect(normalizePayeeStem("Co.")).toBe("co");
		expect(
			names(groupDuplicatePayees([payee("a", "76"), payee("b", "Inc")])),
		).toEqual([]);
	});

	it("returns the same groups, in the same order, whatever the input order", () => {
		const catalog = [
			payee("p1", "Starbucks"),
			payee("p2", "STARBUCKS #1234"),
			payee("p3", "Landlord"),
			payee("p4", "Acme Inc."),
			payee("p5", "ACME"),
			payee("p6", "Starbucks"),
			payee("p7", "starbucks 042"),
		];
		const expected = [
			{
				stem: "acme",
				payees: [payee("p5", "ACME"), payee("p4", "Acme Inc.")],
			},
			{
				stem: "starbucks",
				payees: [
					payee("p1", "Starbucks"),
					payee("p6", "Starbucks"),
					payee("p2", "STARBUCKS #1234"),
					payee("p7", "starbucks 042"),
				],
			},
		];

		expect(groupDuplicatePayees(catalog)).toEqual(expected);
		expect(groupDuplicatePayees([...catalog].reverse())).toEqual(expected);
		expect(
			groupDuplicatePayees([3, 6, 0, 5, 1, 4, 2].map((i) => catalog[i])),
		).toEqual(expected);
	});
});

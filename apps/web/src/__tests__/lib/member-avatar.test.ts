import { describe, expect, it } from "vitest";
import {
	groupBudgets,
	isSharedBudget,
	showsAttribution,
} from "@/lib/budget-groups";
import type { BudgetSummary, MemberAvatarDto } from "@/lib/contracts/budget";
import {
	avatarAppearance,
	avatarColor,
	avatarInitials,
} from "@/lib/member-avatar";

const member = (extra: Partial<MemberAvatarDto> = {}): MemberAvatarDto => ({
	userId: "u1",
	name: "Ana Maria Lopez",
	avatarMode: "initials_color",
	avatarEmoji: null,
	hasAvatarImage: false,
	...extra,
});

describe("avatarInitials", () => {
	it("uses the first and last name", () => {
		expect(avatarInitials("Ana Maria Lopez")).toBe("AL");
		expect(avatarInitials("  bo  ")).toBe("B");
		expect(avatarInitials("")).toBe("?");
		expect(avatarInitials("élan vital")).toBe("ÉV");
	});
});

describe("avatarColor", () => {
	it("is deterministic per member and differs across members", () => {
		expect(avatarColor("u1")).toEqual(avatarColor("u1"));
		const colors = new Set(
			Array.from({ length: 24 }, (_, i) => avatarColor(`user-${i}`).background),
		);
		expect(colors.size).toBeGreaterThan(4);
	});
});

describe("avatarAppearance", () => {
	it("draws initials on a deterministic color by default", () => {
		expect(avatarAppearance(member())).toMatchObject({
			kind: "initials",
			initials: "AL",
			...avatarColor("u1"),
		});
	});

	it("draws the chosen emoji", () => {
		expect(
			avatarAppearance(member({ avatarMode: "emoji", avatarEmoji: "🦊" })),
		).toEqual({ kind: "emoji", emoji: "🦊" });
	});

	it("serves an uploaded image through the authenticated route", () => {
		expect(
			avatarAppearance(
				member({ avatarMode: "uploaded_image", hasAvatarImage: true }),
			),
		).toEqual({ kind: "image", src: "/api/users/u1/avatar" });
	});

	it("falls back to initials when the chosen mode has nothing to show", () => {
		expect(
			avatarAppearance(member({ avatarMode: "emoji", avatarEmoji: null })),
		).toMatchObject({ kind: "initials" });
		expect(
			avatarAppearance(
				member({ avatarMode: "uploaded_image", hasAvatarImage: false }),
			),
		).toMatchObject({ kind: "initials" });
	});
});

describe("budget groups", () => {
	const solo: Pick<BudgetSummary, "members"> = { members: [member()] };
	const shared: Pick<BudgetSummary, "members"> = {
		members: [member(), member({ userId: "u2" })],
	};
	const noMembers: Pick<BudgetSummary, "members"> = {};

	it("splits Personal from Shared, keeping order", () => {
		expect(groupBudgets([shared, solo, noMembers])).toEqual({
			personal: [solo, noMembers],
			shared: [shared],
		});
		expect(isSharedBudget(shared)).toBe(true);
		expect(isSharedBudget(solo)).toBe(false);
	});

	it("hides attribution on a solo Budget unless it opts in", () => {
		expect(showsAttribution(solo)).toBe(false);
		expect(showsAttribution({ ...solo, showAttributionOnSolo: true })).toBe(
			true,
		);
		expect(showsAttribution(shared)).toBe(true);
	});
});

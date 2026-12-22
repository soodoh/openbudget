import type { MemberAvatarDto } from "@/lib/contracts/budget";

/** Hues a member's color is chosen from, spread for contrast between neighbours. */
const AVATAR_HUES = [8, 28, 48, 96, 150, 180, 205, 230, 262, 290, 320, 345];

function hash(value: string): number {
	let result = 5381;
	for (let i = 0; i < value.length; i += 1) {
		result = ((result << 5) + result + value.charCodeAt(i)) >>> 0;
	}
	return result;
}

/** The same color for the same member everywhere, with no stored choice. */
export function avatarColor(userId: string): {
	background: string;
	foreground: string;
} {
	const hue = AVATAR_HUES[hash(userId) % AVATAR_HUES.length];
	return {
		background: `hsl(${hue} 55% 38%)`,
		foreground: "hsl(0 0% 100%)",
	};
}

/** Up to two capital letters: first and last name, or one for a single name. */
export function avatarInitials(name: string): string {
	const words = name
		.trim()
		.split(/\s+/)
		.filter((word) => word.length > 0);
	if (words.length === 0) return "?";
	const first = [...words[0]][0];
	const last = words.length > 1 ? [...words[words.length - 1]][0] : "";
	return `${first}${last}`.toUpperCase();
}

export type AvatarAppearance =
	| { kind: "image"; src: string }
	| { kind: "emoji"; emoji: string }
	| {
			kind: "initials";
			initials: string;
			background: string;
			foreground: string;
	  };

/** What to draw for a member; a mode with nothing to show falls back to initials. */
export function avatarAppearance(member: MemberAvatarDto): AvatarAppearance {
	if (member.avatarMode === "uploaded_image" && member.hasAvatarImage) {
		return {
			kind: "image",
			src: `/api/users/${encodeURIComponent(member.userId)}/avatar`,
		};
	}
	if (member.avatarMode === "emoji" && member.avatarEmoji) {
		return { kind: "emoji", emoji: member.avatarEmoji };
	}
	return {
		kind: "initials",
		initials: avatarInitials(member.name),
		...avatarColor(member.userId),
	};
}

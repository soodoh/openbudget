import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import type { MemberAvatarDto } from "@/lib/contracts/budget";
import { avatarAppearance } from "@/lib/member-avatar";

/** A Member Avatar: initials on a member color, an emoji, or an uploaded image. */
export function MemberAvatar({
	member,
	size = "default",
}: {
	member: MemberAvatarDto;
	size?: "default" | "sm" | "lg";
}) {
	const look = avatarAppearance(member);
	return (
		<Avatar size={size} title={member.name} data-testid="member-avatar">
			{look.kind === "image" && (
				<AvatarImage src={look.src} alt={member.name} />
			)}
			{look.kind === "image" ? (
				<AvatarFallback>{member.name.slice(0, 1).toUpperCase()}</AvatarFallback>
			) : look.kind === "emoji" ? (
				<AvatarFallback aria-label={member.name}>{look.emoji}</AvatarFallback>
			) : (
				<AvatarFallback
					aria-label={member.name}
					style={{ background: look.background, color: look.foreground }}
				>
					{look.initials}
				</AvatarFallback>
			)}
		</Avatar>
	);
}

/** Overlapping avatars for a Budget's members, with a +N for the rest. */
export function MemberAvatarStack({
	members,
	max = 3,
}: {
	members: readonly MemberAvatarDto[];
	max?: number;
}) {
	const shown = members.slice(0, max);
	const extra = members.length - shown.length;
	return (
		<span
			className="flex items-center -space-x-2"
			role="img"
			aria-label={`${members.length} ${members.length === 1 ? "member" : "members"}`}
		>
			{shown.map((member) => (
				<MemberAvatar key={member.userId} member={member} size="sm" />
			))}
			{extra > 0 && (
				<span className="z-10 flex size-6 items-center justify-center rounded-full bg-muted text-xs text-muted-foreground ring-2 ring-background">
					+{extra}
				</span>
			)}
		</span>
	);
}

import { Users } from "lucide-react";
import { MemberAvatar } from "@/components/member-avatar";
import { Button } from "@/components/ui/button";
import type { MemberAvatarDto } from "@/lib/contracts/budget";
import { SHARED_ATTRIBUTION_FILTER } from "@/lib/contracts/common";
import { cn } from "@/lib/utils";

const INHERIT_VALUE = "__inherit__";
const SHARED_VALUE = "__shared__";

export interface AttributionGroup<T> {
	key: string;
	label: string;
	userId: string | null;
	items: T[];
}

/**
 * Groups items by Member Attribution: `Shared` first, then each Budget member
 * in roster order, plus a `Former member` bucket if any item still carries an
 * unmapped user ID. Empty buckets are omitted.
 */
export function groupByMemberAttribution<T>(
	items: readonly T[],
	members: readonly { userId: string; name: string }[],
	getAttributedUserId: (item: T) => string | null | undefined,
): AttributionGroup<T>[] {
	const shared: T[] = [];
	const byMember = new Map<string, T[]>(
		members.map((member) => [member.userId, []]),
	);
	const former: T[] = [];

	for (const item of items) {
		const userId = getAttributedUserId(item) ?? null;
		if (userId === null) {
			shared.push(item);
			continue;
		}
		const bucket = byMember.get(userId);
		if (bucket) bucket.push(item);
		else former.push(item);
	}

	const groups: AttributionGroup<T>[] = [];
	if (shared.length > 0) {
		groups.push({
			key: "shared",
			label: "Shared",
			userId: null,
			items: shared,
		});
	}
	for (const member of members) {
		const memberItems = byMember.get(member.userId) ?? [];
		if (memberItems.length > 0) {
			groups.push({
				key: member.userId,
				label: member.name,
				userId: member.userId,
				items: memberItems,
			});
		}
	}
	if (former.length > 0) {
		groups.push({
			key: "former",
			label: "Former member",
			userId: null,
			items: former,
		});
	}
	return groups;
}

/** Who an account, transaction, or split line is attributed to: avatar or Shared. */
export function MemberAttributionBadge({
	members,
	userId,
	testId,
	showSrLabel = false,
	className,
}: {
	members: readonly MemberAvatarDto[];
	userId: string | null | undefined;
	testId?: string;
	showSrLabel?: boolean;
	className?: string;
}) {
	const member = userId
		? members.find((candidate) => candidate.userId === userId)
		: undefined;
	if (!member) {
		return (
			<span
				data-testid={testId}
				title="Shared"
				className={cn(
					"inline-flex shrink-0 items-center text-[11px] text-muted-foreground",
					className,
				)}
			>
				Shared
			</span>
		);
	}
	return (
		<span
			data-testid={testId}
			className={cn(
				"inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground",
				className,
			)}
		>
			<MemberAvatar member={member} size="sm" />
			{showSrLabel && (
				<span className="sr-only">Attributed to {member.name}</span>
			)}
		</span>
	);
}

/** Section header label for a Member Attribution group: avatar + name, or Shared. */
export function MemberAttributionGroupHeading({
	members,
	userId,
	label,
}: {
	members: readonly MemberAvatarDto[];
	userId: string | null;
	label: string;
}) {
	const member = userId
		? members.find((candidate) => candidate.userId === userId)
		: undefined;
	return (
		<span className="inline-flex items-center gap-1.5">
			{member && <MemberAvatar member={member} size="sm" />}
			<span>{label}</span>
		</span>
	);
}

/** Filter select slicing accounts or transactions by `""` (All), `"shared"`, or member userId. */
export function MemberAttributionFilterSelect({
	members,
	value,
	onChange,
	ariaLabel,
	className,
}: {
	members: readonly { userId: string; name: string }[];
	value: string;
	onChange: (value: string) => void;
	ariaLabel: string;
	className?: string;
}) {
	return (
		<select
			aria-label={ariaLabel}
			className={cn(
				"h-7 rounded-lg border bg-background px-2 text-xs",
				className,
			)}
			value={value}
			onChange={(event) => onChange(event.target.value)}
		>
			<option value="">All members</option>
			<option value={SHARED_ATTRIBUTION_FILTER}>Shared</option>
			{members.map((member) => (
				<option key={member.userId} value={member.userId}>
					{member.name}
				</option>
			))}
		</select>
	);
}

/**
 * Value select for editing an account, transaction, split line, or rule's
 * Member Attribution (`null` = Shared, `string` = member userId, and optional
 * `undefined` = inherit/leave-unchanged when `inheritLabel` is provided).
 */
export function MemberAttributionSelect({
	id,
	ariaLabel,
	members,
	value,
	onChange,
	inheritLabel,
	disabled,
	className,
}: {
	id?: string;
	ariaLabel?: string;
	members: readonly { userId: string; name: string }[];
	value: string | null | undefined;
	onChange: (value: string | null | undefined) => void;
	inheritLabel?: string;
	disabled?: boolean;
	className?: string;
}) {
	const selectValue =
		value === undefined
			? inheritLabel !== undefined
				? INHERIT_VALUE
				: SHARED_VALUE
			: (value ?? SHARED_VALUE);
	return (
		<select
			id={id}
			aria-label={ariaLabel}
			className={cn(
				"h-8 rounded-lg border bg-background px-2 text-sm",
				className,
			)}
			value={selectValue}
			disabled={disabled}
			onChange={(event) => {
				const raw = event.target.value;
				if (raw === INHERIT_VALUE) onChange(undefined);
				else if (raw === SHARED_VALUE) onChange(null);
				else onChange(raw);
			}}
		>
			{inheritLabel !== undefined && (
				<option value={INHERIT_VALUE}>{inheritLabel}</option>
			)}
			<option value={SHARED_VALUE}>Shared</option>
			{members.map((member) => (
				<option key={member.userId} value={member.userId}>
					{member.name}
				</option>
			))}
		</select>
	);
}

/** Toggle button grouping Accounts or Register rows by Member Attribution. */
export function MemberAttributionGroupButton({
	active,
	onToggle,
	ariaLabel,
	compact = false,
	className,
}: {
	active: boolean;
	onToggle: () => void;
	ariaLabel: string;
	compact?: boolean;
	className?: string;
}) {
	return (
		<Button
			type="button"
			size={compact ? "icon-xs" : "sm"}
			variant={active ? "default" : "outline"}
			aria-label={ariaLabel}
			aria-pressed={active}
			title={ariaLabel}
			onClick={onToggle}
			className={className}
		>
			<Users className="size-3.5" aria-hidden="true" />
			{!compact && "Group by member"}
		</Button>
	);
}

import { X } from "lucide-react";
import type { TagReference } from "@/lib/contracts/ledger";
import { cn } from "@/lib/utils";
import { getTagColorStyle } from "./tag-styles";

interface TagPillProps {
	tag: TagReference;
	size?: "xs" | "sm";
	onRemove?: () => void;
	removeLabel?: string;
	className?: string;
}

export function TagPill({
	tag,
	size = "sm",
	onRemove,
	removeLabel,
	className,
}: TagPillProps) {
	const style = getTagColorStyle(tag.color);
	return (
		<span
			data-testid={`tag-pill-${tag.id}`}
			title={tag.isArchived ? `${tag.name} (Archived)` : tag.name}
			className={cn(
				"inline-flex max-w-full items-center gap-1 rounded-full border font-medium leading-none whitespace-nowrap",
				size === "xs" ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-0.5 text-xs",
				style.pillClass,
				tag.isArchived && "border-dashed opacity-75",
				className,
			)}
		>
			<span
				className={cn(
					"shrink-0 rounded-full",
					size === "xs" ? "size-1.5" : "size-2",
					style.dotClass,
				)}
				aria-hidden="true"
			/>
			<span className="truncate">{tag.name}</span>
			{onRemove && (
				<button
					type="button"
					onClick={(event) => {
						event.stopPropagation();
						onRemove();
					}}
					aria-label={removeLabel ?? `Remove tag ${tag.name}`}
					className="-mr-0.5 inline-flex size-3.5 shrink-0 items-center justify-center rounded-full hover:bg-black/10 dark:hover:bg-white/15"
				>
					<X className="size-2.5" />
				</button>
			)}
		</span>
	);
}

interface TagPillListProps {
	tags: readonly TagReference[];
	size?: "xs" | "sm";
	className?: string;
}

export function TagPillList({
	tags,
	size = "xs",
	className,
}: TagPillListProps) {
	if (tags.length === 0) return null;
	return (
		<div className={cn("flex flex-wrap items-center gap-1", className)}>
			{tags.map((tag) => (
				<TagPill key={tag.id} tag={tag} size={size} />
			))}
		</div>
	);
}

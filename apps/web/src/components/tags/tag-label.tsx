import type { TagReference } from "@/lib/contracts/ledger";
import { useDifferentiateWithoutColor } from "@/lib/differentiate-without-color";
import { cn } from "@/lib/utils";
import { getTagColorStyle } from "./tag-styles";

export function TagLabel({
	tag,
	dotSize = "size-2",
	className,
}: {
	tag: Pick<TagReference, "name" | "color">;
	dotSize?: "size-1.5" | "size-2" | "size-2.5" | "size-3";
	className?: string;
}) {
	const differentiateWithoutColor = useDifferentiateWithoutColor();
	return (
		<span className={cn("inline-flex min-w-0 items-center gap-1", className)}>
			{differentiateWithoutColor ? (
				<span aria-hidden="true" className="shrink-0 font-bold">
					#
				</span>
			) : (
				<span
					aria-hidden="true"
					className={cn(
						"shrink-0 rounded-full",
						dotSize,
						getTagColorStyle(tag.color).dotClass,
					)}
				/>
			)}
			<span
				className={
					differentiateWithoutColor
						? "min-w-0 wrap-anywhere whitespace-normal"
						: "truncate"
				}
			>
				{tag.name}
			</span>
		</span>
	);
}

import { cn } from "@/lib/utils";

export const gridColumns =
	"grid grid-cols-[minmax(112px,1fr)_repeat(3,minmax(108px,128px))] gap-2";

export function GridHeader() {
	return (
		<div
			className={cn(
				gridColumns,
				"sticky top-0 z-10 items-center border-b bg-background px-[9px] py-2",
			)}
		>
			{["Category", "Assigned", "Activity", "Available"].map(
				(column, index) => (
					<span
						key={column}
						className={cn(
							"text-xs font-medium uppercase tracking-wide text-muted-foreground",
							index > 0 && "text-right",
						)}
					>
						{column}
					</span>
				),
			)}
		</div>
	);
}

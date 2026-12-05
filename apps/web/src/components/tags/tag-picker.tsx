import { Check, Plus, Tag } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { TagReference, TagSummary } from "@/lib/contracts/ledger";
import { cn } from "@/lib/utils";
import { TagPill } from "./tag-pill";
import { getTagColorStyle } from "./tag-styles";

interface TagPickerProps {
	tags: readonly TagSummary[];
	selectedIds: readonly string[];
	selectedTags?: readonly TagReference[];
	onChange: (nextIds: string[]) => void;
	disabled?: boolean;
	id?: string;
	ariaLabel?: string;
	placeholder?: string;
	compact?: boolean;
	showSelectedPills?: boolean;
	includeArchivedInMenu?: boolean;
}

export function TagPicker({
	tags,
	selectedIds,
	selectedTags,
	onChange,
	disabled = false,
	id,
	ariaLabel = "Select tags",
	placeholder = "Add tags",
	compact = false,
	showSelectedPills = true,
	includeArchivedInMenu = false,
}: TagPickerProps) {
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const containerRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (!open) return;
		function handleOutsideClick(event: MouseEvent) {
			if (
				containerRef.current &&
				!containerRef.current.contains(event.target as Node)
			) {
				setOpen(false);
				setQuery("");
			}
		}
		function handleKeyDown(event: KeyboardEvent) {
			if (event.key === "Escape") {
				setOpen(false);
				setQuery("");
			}
		}
		document.addEventListener("mousedown", handleOutsideClick);
		document.addEventListener("keydown", handleKeyDown);
		return () => {
			document.removeEventListener("mousedown", handleOutsideClick);
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [open]);

	const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

	const tagLookup = useMemo(() => {
		const map = new Map<string, TagReference>();
		for (const t of tags) {
			map.set(t.id, {
				id: t.id,
				name: t.name,
				color: t.color,
				isArchived: t.isArchived,
			});
		}
		if (selectedTags) {
			for (const t of selectedTags) {
				if (!map.has(t.id)) map.set(t.id, t);
			}
		}
		return map;
	}, [tags, selectedTags]);

	const resolvedSelected = useMemo(
		() =>
			selectedIds
				.map((tagId) => tagLookup.get(tagId))
				.filter((item): item is TagReference => item !== undefined),
		[selectedIds, tagLookup],
	);

	const selectableTags = useMemo(() => {
		const pool = includeArchivedInMenu
			? tags
			: tags.filter((tag) => !tag.isArchived);
		const trimmed = query.trim().toLocaleLowerCase();
		if (!trimmed) return pool;
		return pool.filter((tag) => tag.name.toLocaleLowerCase().includes(trimmed));
	}, [tags, includeArchivedInMenu, query]);

	function toggleTag(tagId: string) {
		if (selectedSet.has(tagId)) {
			onChange(selectedIds.filter((existing) => existing !== tagId));
		} else {
			onChange([...selectedIds, tagId]);
		}
	}

	return (
		<div ref={containerRef} className="relative">
			<div
				className={cn(
					"flex flex-wrap items-center gap-1",
					!compact &&
						"min-h-9 rounded-md border border-input bg-transparent px-2 py-1 text-sm shadow-xs",
					disabled && "opacity-60",
				)}
			>
				{showSelectedPills &&
					resolvedSelected.map((tag) => (
						<TagPill
							key={tag.id}
							tag={tag}
							size={compact ? "xs" : "sm"}
							onRemove={disabled ? undefined : () => toggleTag(tag.id)}
						/>
					))}

				<Button
					id={id}
					type="button"
					variant={compact ? "ghost" : "ghost"}
					size="xs"
					disabled={disabled}
					aria-label={ariaLabel}
					aria-expanded={open}
					aria-haspopup="listbox"
					onClick={() => setOpen((prev) => !prev)}
					className={cn(
						compact
							? "h-5 px-1 text-[11px] text-muted-foreground hover:text-foreground"
							: "h-6 px-1.5 text-xs text-muted-foreground hover:text-foreground",
					)}
				>
					{compact ? (
						<Plus className="size-3" />
					) : (
						<>
							<Tag className="size-3" />
							{resolvedSelected.length === 0 ? placeholder : "Add"}
						</>
					)}
				</Button>
			</div>

			{open && !disabled && (
				<div
					role="listbox"
					aria-multiselectable="true"
					aria-label={`${ariaLabel} options`}
					className="absolute top-full left-0 z-50 mt-1 w-56 rounded-lg border bg-popover p-1.5 text-popover-foreground shadow-md"
				>
					{tags.length > 5 && (
						<Input
							type="search"
							value={query}
							onChange={(event) => setQuery(event.target.value)}
							placeholder="Filter tags..."
							aria-label="Filter tags"
							className="mb-1.5 h-7 text-xs"
						/>
					)}

					{selectableTags.length === 0 ? (
						<p className="px-2 py-2 text-center text-xs text-muted-foreground">
							{query.trim() ? "No matching tags" : "No active tags"}
						</p>
					) : (
						<div className="max-h-48 space-y-0.5 overflow-y-auto">
							{selectableTags.map((tag) => {
								const isSelected = selectedSet.has(tag.id);
								const style = getTagColorStyle(tag.color);
								return (
									<button
										key={tag.id}
										type="button"
										role="option"
										aria-selected={isSelected}
										onClick={() => toggleTag(tag.id)}
										className={cn(
											"flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent hover:text-accent-foreground",
											isSelected && "bg-accent/60 font-medium",
										)}
									>
										<span
											className={cn(
												"flex size-3.5 shrink-0 items-center justify-center rounded border",
												isSelected
													? "border-primary bg-primary text-primary-foreground"
													: "border-input",
											)}
											aria-hidden="true"
										>
											{isSelected && <Check className="size-2.5" />}
										</span>
										<span
											className={cn(
												"size-2 shrink-0 rounded-full",
												style.dotClass,
											)}
											aria-hidden="true"
										/>
										<span className="truncate">{tag.name}</span>
										{tag.isArchived && (
											<span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
												Archived
											</span>
										)}
									</button>
								);
							})}
						</div>
					)}
				</div>
			)}
		</div>
	);
}

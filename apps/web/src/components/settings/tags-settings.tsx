import {
	Archive,
	ArchiveRestore,
	ArrowDown,
	ArrowUp,
	Pencil,
	Trash2,
} from "lucide-react";
import { useState } from "react";
import {
	getTagColorStyle,
	TAG_COLOR_OPTIONS,
} from "@/components/tags/tag-styles";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	type BudgetRole,
	TAG_COLOR_LABELS,
	type TagColor,
} from "@/lib/contracts/common";
import type { TagSummary } from "@/lib/contracts/ledger";
import {
	useCreateTag,
	useDeleteTag,
	useReorderTags,
	useTags,
	useUpdateTag,
} from "@/lib/hooks/use-tags";

function formatUsageCount(count: number): string {
	return count === 1 ? "1 use" : `${count} uses`;
}

function formatUsageBreakdown(tag: TagSummary): string {
	const parts: string[] = [];
	if (tag.usage.transactions > 0) {
		parts.push(
			`${tag.usage.transactions} ${tag.usage.transactions === 1 ? "transaction" : "transactions"}`,
		);
	}
	if (tag.usage.splits > 0) {
		parts.push(
			`${tag.usage.splits} ${tag.usage.splits === 1 ? "split" : "splits"}`,
		);
	}
	if (tag.usage.scheduledTransactions > 0) {
		parts.push(
			`${tag.usage.scheduledTransactions} ${tag.usage.scheduledTransactions === 1 ? "scheduled transaction" : "scheduled transactions"}`,
		);
	}
	return parts.length > 0 ? ` (${parts.join(", ")})` : "";
}

export function TagsSettings({
	budgetId,
	role,
}: {
	budgetId: string;
	role: BudgetRole;
}) {
	const canManage = role === "owner" || role === "editor";
	const tagsQuery = useTags(budgetId);
	const createTag = useCreateTag(budgetId);
	const updateTag = useUpdateTag(budgetId);
	const reorderTags = useReorderTags(budgetId);
	const deleteTag = useDeleteTag(budgetId);

	const [newName, setNewName] = useState("");
	const [newColor, setNewColor] = useState<TagColor>("blue");
	const [editingId, setEditingId] = useState<string | null>(null);
	const [editName, setEditName] = useState("");
	const [editColor, setEditColor] = useState<TagColor>("slate");
	const [tagToDelete, setTagToDelete] = useState<TagSummary | null>(null);

	const busy =
		createTag.isPending ||
		updateTag.isPending ||
		reorderTags.isPending ||
		deleteTag.isPending;
	const error =
		createTag.error ?? updateTag.error ?? reorderTags.error ?? deleteTag.error;

	function clearErrors() {
		createTag.reset();
		updateTag.reset();
		reorderTags.reset();
		deleteTag.reset();
	}

	function handleCreate(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		const trimmed = newName.trim();
		if (!trimmed) return;
		clearErrors();
		createTag.mutate(
			{ name: trimmed, color: newColor },
			{
				onSuccess: () => {
					setNewName("");
				},
			},
		);
	}

	function startEdit(tag: TagSummary) {
		clearErrors();
		setEditingId(tag.id);
		setEditName(tag.name);
		setEditColor(tag.color);
	}

	function saveEdit(tagId: string) {
		const trimmed = editName.trim();
		if (!trimmed) return;
		clearErrors();
		updateTag.mutate(
			{ tagId, name: trimmed, color: editColor },
			{
				onSuccess: () => {
					setEditingId(null);
				},
			},
		);
	}

	function moveTag(tags: TagSummary[], index: number, direction: -1 | 1) {
		const targetIndex = index + direction;
		if (targetIndex < 0 || targetIndex >= tags.length) return;
		clearErrors();
		const orderedIds = tags.map((tag) => tag.id);
		const [moved] = orderedIds.splice(index, 1);
		orderedIds.splice(targetIndex, 0, moved);
		reorderTags.mutate({ orderedIds });
	}

	function confirmDelete() {
		if (!tagToDelete) return;
		clearErrors();
		const deletingId = tagToDelete.id;
		deleteTag.mutate(deletingId, {
			onSuccess: () => {
				setTagToDelete(null);
				if (editingId === deletingId) {
					setEditingId(null);
				}
			},
		});
	}

	const tags = tagsQuery.data ?? [];

	return (
		<Card id="tags">
			<CardHeader>
				<CardTitle>
					<h2>Tags</h2>
				</CardTitle>
				<CardDescription>
					{canManage
						? "Create, rename, recolor, reorder, archive, or delete tags used across transactions, splits, and scheduled transactions. Archiving hides a tag from pickers while preserving existing history."
						: "Tags organize transactions across categories. Viewers have read-only access to tags."}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				{canManage && (
					<form
						onSubmit={handleCreate}
						className="flex flex-wrap items-end gap-3"
					>
						<div className="min-w-0 flex-1 space-y-1.5 sm:max-w-xs">
							<Label htmlFor="new-tag-name">Tag Name</Label>
							<Input
								id="new-tag-name"
								value={newName}
								onChange={(event) => setNewName(event.target.value)}
								placeholder="e.g. Vacation"
								maxLength={50}
								disabled={busy}
								required
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="new-tag-color">Color</Label>
							<TagColorSelect
								id="new-tag-color"
								color={newColor}
								disabled={busy}
								onChange={setNewColor}
							/>
						</div>
						<Button type="submit" disabled={!newName.trim() || busy}>
							Add Tag
						</Button>
					</form>
				)}

				{error && (
					<p role="alert" className="text-sm text-destructive">
						{error.message}
					</p>
				)}

				{tagsQuery.isPending ? (
					<p role="status" className="text-sm text-muted-foreground">
						Loading tags…
					</p>
				) : tagsQuery.isError ? (
					<p role="alert" className="text-sm text-destructive">
						{tagsQuery.error.message}
					</p>
				) : tags.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						No tags yet.{" "}
						{canManage
							? "Add your first tag above to start organizing transactions."
							: ""}
					</p>
				) : (
					<ul aria-label="Budget tags" className="divide-y rounded-lg border">
						{tags.map((tag, index) => {
							const style = getTagColorStyle(tag.color);
							const isEditing = editingId === tag.id;
							return (
								<li
									key={tag.id}
									className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3"
								>
									{isEditing ? (
										<div className="flex flex-1 flex-wrap items-center gap-2">
											<Input
												aria-label={`Edit name for ${tag.name}`}
												value={editName}
												onChange={(event) => setEditName(event.target.value)}
												maxLength={50}
												className="max-w-xs"
												disabled={busy}
											/>
											<TagColorSelect
												label={`Edit color for ${tag.name}`}
												color={editColor}
												disabled={busy}
												onChange={setEditColor}
											/>
											<Button
												type="button"
												size="sm"
												disabled={!editName.trim() || busy}
												onClick={() => saveEdit(tag.id)}
											>
												Save
											</Button>
											<Button
												type="button"
												size="sm"
												variant="ghost"
												disabled={busy}
												onClick={() => setEditingId(null)}
											>
												Cancel
											</Button>
										</div>
									) : (
										<>
											<div className="flex min-w-0 flex-1 basis-44 items-center gap-2.5">
												<span
													className={`size-3 shrink-0 rounded-full ${style.dotClass}`}
													aria-hidden="true"
												/>
												<span className="truncate font-medium">{tag.name}</span>
												{tag.isArchived && (
													<Badge variant="secondary">Archived</Badge>
												)}
											</div>
											<span className="text-xs text-muted-foreground">
												{formatUsageCount(tag.usageCount)}
											</span>
											{canManage && (
												<div className="flex items-center gap-1">
													<Button
														type="button"
														variant="ghost"
														size="icon-sm"
														aria-label={`Move ${tag.name} up`}
														disabled={busy || index === 0}
														onClick={() => moveTag(tags, index, -1)}
													>
														<ArrowUp className="size-3.5" />
													</Button>
													<Button
														type="button"
														variant="ghost"
														size="icon-sm"
														aria-label={`Move ${tag.name} down`}
														disabled={busy || index === tags.length - 1}
														onClick={() => moveTag(tags, index, 1)}
													>
														<ArrowDown className="size-3.5" />
													</Button>
													<Button
														type="button"
														variant="ghost"
														size="icon-sm"
														aria-label={`Edit ${tag.name}`}
														disabled={busy}
														onClick={() => startEdit(tag)}
													>
														<Pencil className="size-3.5" />
													</Button>
													<Button
														type="button"
														variant="ghost"
														size="sm"
														aria-label={`${tag.isArchived ? "Unarchive" : "Archive"} ${tag.name}`}
														disabled={busy}
														onClick={() => {
															clearErrors();
															updateTag.mutate({
																tagId: tag.id,
																isArchived: !tag.isArchived,
															});
														}}
													>
														{tag.isArchived ? (
															<>
																<ArchiveRestore className="mr-1 size-3.5" />
																Unarchive
															</>
														) : (
															<>
																<Archive className="mr-1 size-3.5" />
																Archive
															</>
														)}
													</Button>
													<Button
														type="button"
														variant="ghost"
														size="icon-sm"
														className="text-destructive hover:text-destructive"
														aria-label={`Delete ${tag.name}`}
														disabled={busy}
														onClick={() => {
															clearErrors();
															setTagToDelete(tag);
														}}
													>
														<Trash2 className="size-3.5" />
													</Button>
												</div>
											)}
										</>
									)}
								</li>
							);
						})}
					</ul>
				)}

				<Dialog
					open={tagToDelete !== null}
					onOpenChange={(open) => {
						if (!open) setTagToDelete(null);
					}}
				>
					<DialogContent>
						<DialogHeader>
							<DialogTitle>Delete tag "{tagToDelete?.name}"?</DialogTitle>
							<DialogDescription>
								{tagToDelete && tagToDelete.usageCount > 0
									? `This tag is currently used on ${tagToDelete.usageCount} ${tagToDelete.usageCount === 1 ? "item" : "items"}${formatUsageBreakdown(tagToDelete)}. Deleting it permanently removes the tag from all existing references. Archive it instead if you want to keep history.`
									: "This tag is not currently used on any items. Deleting it permanently removes it from this budget."}
							</DialogDescription>
						</DialogHeader>
						<DialogFooter showCloseButton>
							<Button
								type="button"
								variant="destructive"
								disabled={deleteTag.isPending}
								onClick={confirmDelete}
							>
								{deleteTag.isPending ? "Deleting…" : "Delete Tag"}
							</Button>
						</DialogFooter>
					</DialogContent>
				</Dialog>
			</CardContent>
		</Card>
	);
}

function TagColorSelect({
	id,
	label,
	color,
	disabled,
	onChange,
}: {
	id?: string;
	label?: string;
	color: TagColor;
	disabled: boolean;
	onChange: (value: TagColor) => void;
}) {
	return (
		<Select
			items={TAG_COLOR_LABELS}
			value={color}
			disabled={disabled}
			onValueChange={(value) => {
				if (value) onChange(value as TagColor);
			}}
		>
			<SelectTrigger id={id} aria-label={label} className="w-32">
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{TAG_COLOR_OPTIONS.map((option) => (
					<SelectItem key={option.value} value={option.value}>
						<span className="inline-flex items-center gap-2">
							<span
								className={`size-2.5 shrink-0 rounded-full ${option.dotClass}`}
								aria-hidden="true"
							/>
							{option.label}
						</span>
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

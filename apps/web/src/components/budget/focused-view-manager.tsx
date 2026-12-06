import { ArrowDown, ArrowUp } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { GridGroup } from "@/lib/contracts/budget";
import type {
	SavedFocusedView,
	SaveFocusedViewInput,
} from "@/lib/contracts/focused-views";
import { useChangeFocusedView } from "@/lib/hooks/use-focused-views";

type Panel =
	| { kind: "manage" }
	| { kind: "edit"; view?: SavedFocusedView }
	| { kind: "delete"; view: SavedFocusedView };

export function FocusedViewManager({
	budgetId,
	groups,
	views,
	onDelete,
}: {
	budgetId: string;
	groups: GridGroup[];
	views?: SavedFocusedView[];
	onDelete: (id: string) => void;
}) {
	const [panel, setPanel] = useState<Panel | null>(null);
	const change = useChangeFocusedView(budgetId);
	const pending = change.isPending;
	const editing = panel?.kind === "edit" ? panel.view : undefined;
	const manage: Panel = { kind: "manage" };

	function navigate(next: Panel | null) {
		change.reset();
		setPanel(next);
	}

	function reorder(index: number, offset: -1 | 1) {
		if (!views) return;
		const viewIds = views.map(({ id }) => id);
		const target = index + offset;
		[viewIds[index], viewIds[target]] = [viewIds[target], viewIds[index]];
		change.mutate({ kind: "reorder", viewIds });
	}

	return (
		<Dialog
			open={panel !== null}
			onOpenChange={(open) => {
				if (!open && !pending) navigate(null);
			}}
		>
			<DialogTrigger
				onClick={() => navigate({ kind: "edit" })}
				render={
					<Button
						variant="outline"
						size="sm"
						className="rounded-full"
						disabled={!views}
					>
						New View
					</Button>
				}
			/>
			<DialogTrigger
				onClick={() => navigate(manage)}
				render={
					<Button variant="ghost" size="sm" disabled={!views?.length}>
						Manage Views
					</Button>
				}
			/>
			<DialogContent className="sm:max-w-lg" showCloseButton={!pending}>
				<DialogHeader>
					<DialogTitle>
						{panel?.kind === "delete"
							? "Delete Focused View?"
							: panel?.kind === "edit"
								? editing
									? "Edit Focused View"
									: "New Focused View"
								: "Manage Focused Views"}
					</DialogTitle>
					<DialogDescription>
						{panel?.kind === "delete"
							? `“${panel.view.name}” will be removed for everyone in this Budget. Categories and their amounts are not changed.`
							: panel?.kind === "edit"
								? "Choose which Categories this view includes. Hidden Categories appear only when unhidden."
								: "Changes to saved Focused Views are shared with everyone in this Budget."}
					</DialogDescription>
				</DialogHeader>
				{change.error && (
					<p role="alert" className="text-destructive">
						{change.error.message}
					</p>
				)}
				{panel?.kind === "manage" &&
					(views?.length ? (
						<ol className="max-h-[55dvh] space-y-1 overflow-auto">
							{views.map((view, index) => (
								<li key={view.id} className="flex items-center gap-1">
									<Button
										type="button"
										variant="ghost"
										size="sm"
										className="min-w-0 flex-1 justify-start"
										aria-label={`Edit ${view.name}`}
										disabled={pending}
										onClick={() => navigate({ kind: "edit", view })}
									>
										<span className="truncate">{view.name}</span>
									</Button>
									<Button
										type="button"
										variant="outline"
										size="icon-sm"
										aria-label={`Move ${view.name} up`}
										disabled={pending || index === 0}
										onClick={() => reorder(index, -1)}
									>
										<ArrowUp />
									</Button>
									<Button
										type="button"
										variant="outline"
										size="icon-sm"
										aria-label={`Move ${view.name} down`}
										disabled={pending || index === views.length - 1}
										onClick={() => reorder(index, 1)}
									>
										<ArrowDown />
									</Button>
								</li>
							))}
						</ol>
					) : (
						<p>No saved Focused Views.</p>
					))}
				{panel?.kind === "edit" && (
					<FocusedViewForm
						key={editing?.id ?? "new"}
						view={editing}
						groups={groups}
						pending={pending}
						onCancel={() => navigate(editing ? manage : null)}
						onDelete={
							editing && (() => navigate({ kind: "delete", view: editing }))
						}
						onSave={(input) => {
							void change
								.mutateAsync({ kind: "save", id: editing?.id, input })
								.then(() => navigate(editing ? manage : null))
								.catch(() => {
									/* Render the mutation error in the dialog. */
								});
						}}
					/>
				)}
				{panel?.kind === "delete" && (
					<DialogFooter>
						<Button
							variant="outline"
							disabled={pending}
							onClick={() => navigate({ kind: "edit", view: panel.view })}
						>
							Cancel
						</Button>
						<Button
							variant="destructive"
							disabled={pending}
							onClick={() => {
								const { id } = panel.view;
								void change
									.mutateAsync({ kind: "delete", id })
									.then(() => {
										onDelete(id);
										navigate(manage);
									})
									.catch(() => {
										/* Render the mutation error in the dialog. */
									});
							}}
						>
							Delete Focused View
						</Button>
					</DialogFooter>
				)}
			</DialogContent>
		</Dialog>
	);
}

function FocusedViewForm({
	view,
	groups,
	pending,
	onSave,
	onCancel,
	onDelete,
}: {
	view?: SavedFocusedView;
	groups: GridGroup[];
	pending: boolean;
	onSave: (input: SaveFocusedViewInput) => void;
	onCancel: () => void;
	onDelete?: () => void;
}) {
	const nameId = useId();
	const [name, setName] = useState(view?.name ?? "");
	const [selection, setSelection] = useState(() => new Set(view?.categoryIds));
	return (
		<form
			className="grid gap-4"
			onSubmit={(event) => {
				event.preventDefault();
				if (pending || !name.trim()) return;
				onSave({
					name: name.trim(),
					categoryIds: groups.flatMap(({ categories }) =>
						categories
							.filter(({ id }) => selection.has(id))
							.map(({ id }) => id),
					),
				});
			}}
		>
			<label className="grid gap-1.5" htmlFor={nameId}>
				View name
				<Input
					id={nameId}
					value={name}
					required
					maxLength={100}
					disabled={pending}
					onChange={(event) => setName(event.target.value)}
				/>
			</label>
			<div className="max-h-[40dvh] space-y-3 overflow-auto rounded-md border p-3">
				{groups
					.filter(({ categories }) => categories.length > 0)
					.map((group) => (
						<fieldset key={group.id} className="grid gap-1" disabled={pending}>
							<legend className="font-medium">
								{group.name}
								{group.isHidden ? " (hidden)" : ""}
							</legend>
							{group.categories.map((category) => (
								<label key={category.id} className="flex items-center gap-2">
									<input
										type="checkbox"
										className="size-4"
										checked={selection.has(category.id)}
										onChange={(event) => {
											const { checked } = event.target;
											setSelection((previous) => {
												const next = new Set(previous);
												if (checked) next.add(category.id);
												else next.delete(category.id);
												return next;
											});
										}}
									/>
									{category.name}
									{category.isHidden ? " (hidden)" : ""}
								</label>
							))}
						</fieldset>
					))}
			</div>
			<DialogFooter>
				{onDelete && (
					<Button
						type="button"
						variant="outline"
						className="sm:mr-auto"
						onClick={onDelete}
						disabled={pending}
					>
						Delete View
					</Button>
				)}
				<Button
					type="button"
					variant="outline"
					onClick={onCancel}
					disabled={pending}
				>
					Cancel
				</Button>
				<Button type="submit" disabled={pending || !name.trim()}>
					Save View
				</Button>
			</DialogFooter>
		</form>
	);
}

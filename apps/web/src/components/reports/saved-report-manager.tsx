import { ArrowDown, ArrowUp, Pencil, Trash2 } from "lucide-react";
import { type RefObject, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
	REPORT_TYPE_LABELS,
	type ReportType,
} from "@/lib/contracts/report-types";
import {
	SAVED_REPORT_NAME_MAX_LENGTH,
	type SavedReport,
} from "@/lib/contracts/saved-reports";
import {
	useDeleteSavedReport,
	useReorderSavedReports,
	useSavedReports,
	useUpdateSavedReport,
} from "@/lib/hooks/use-saved-reports";

type ManagerProps = {
	budgetId: string;
	/** The reports the page can open; Saved Reports of other types are left out. */
	reportTypes: readonly ReportType[];
	onRenamed: (report: SavedReport) => void;
	onDeleted: (reportId: string) => void;
};

type Panel =
	| { kind: "list" }
	| { kind: "rename"; report: SavedReport }
	| { kind: "delete"; report: SavedReport };

/** Renames, reorders and deletes Saved Reports. Not for Viewers, who can't. */
export function SavedReportManager({
	open,
	onClose,
	returnFocus,
	...props
}: ManagerProps & {
	open: boolean;
	onClose: () => void;
	returnFocus: RefObject<HTMLButtonElement | null>;
}) {
	// Held here, and the dialog kept open while one is pending: the callbacks that
	// tell the page about a change don't run once their component unmounts.
	const rename = useUpdateSavedReport(props.budgetId);
	const reorder = useReorderSavedReports(props.budgetId);
	const remove = useDeleteSavedReport(props.budgetId);
	const pending = rename.isPending || reorder.isPending || remove.isPending;

	function reset() {
		rename.reset();
		reorder.reset();
		remove.reset();
	}

	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (next || pending) return;
				reset();
				onClose();
			}}
		>
			<DialogContent
				className="sm:max-w-lg"
				finalFocus={returnFocus}
				showCloseButton={!pending}
			>
				<ManagerPanels {...props} {...{ rename, reorder, remove, reset }} />
			</DialogContent>
		</Dialog>
	);
}

/** Mounted only while the dialog is open, so each opening starts at the list. */
function ManagerPanels({
	budgetId,
	reportTypes,
	onRenamed,
	onDeleted,
	rename,
	reorder,
	remove,
	reset,
}: ManagerProps & {
	rename: ReturnType<typeof useUpdateSavedReport>;
	reorder: ReturnType<typeof useReorderSavedReports>;
	remove: ReturnType<typeof useDeleteSavedReport>;
	/** Clears the errors of all three. */
	reset: () => void;
}) {
	const { data, isError } = useSavedReports(budgetId);
	const [panel, setPanel] = useState<Panel>({ kind: "list" });
	const pending = rename.isPending || reorder.isPending || remove.isPending;
	const error = rename.error ?? reorder.error ?? remove.error;

	function navigate(next: Panel) {
		reset();
		setPanel(next);
	}

	/** Swaps two listed reports, leaving those not listed where they are. */
	function swap(a: SavedReport, b: SavedReport) {
		if (!data) return;
		reorder.mutate(
			data.map(({ id }) => (id === a.id ? b.id : id === b.id ? a.id : id)),
		);
	}

	const reports = data?.filter(({ reportType }) =>
		reportTypes.includes(reportType),
	);
	return (
		<>
			<DialogHeader>
				<DialogTitle>
					{panel.kind === "rename"
						? "Rename Saved Report"
						: panel.kind === "delete"
							? "Delete Saved Report?"
							: "Manage Saved Reports"}
				</DialogTitle>
				<DialogDescription>
					{panel.kind === "delete"
						? `“${panel.report.name}” will be deleted for everyone in this Budget. The report on screen stays as it is.`
						: "Changes to Saved Reports are shared with everyone in this Budget."}
				</DialogDescription>
			</DialogHeader>
			{error && (
				<p role="alert" className="text-destructive">
					{error.message}
				</p>
			)}
			{panel.kind === "list" &&
				(!reports ? (
					isError ? (
						<p role="alert" className="text-destructive">
							Unable to load Saved Reports.
						</p>
					) : (
						<p role="status">Loading Saved Reports…</p>
					)
				) : reports.length === 0 ? (
					<p>No Saved Reports yet.</p>
				) : (
					<ol className="max-h-[55dvh] space-y-1 overflow-auto">
						{reports.map((report, index) => (
							<li key={report.id} className="flex items-center gap-1">
								<div className="min-w-0 flex-1">
									<p className="truncate" title={report.name}>
										{report.name}
									</p>
									<p className="text-xs text-muted-foreground">
										{REPORT_TYPE_LABELS[report.reportType]}
									</p>
								</div>
								<Button
									variant="ghost"
									size="icon-sm"
									aria-label={`Rename ${report.name}`}
									disabled={pending}
									onClick={() => navigate({ kind: "rename", report })}
								>
									<Pencil aria-hidden="true" />
								</Button>
								<Button
									variant="outline"
									size="icon-sm"
									aria-label={`Move ${report.name} up`}
									disabled={pending || index === 0}
									onClick={() => swap(report, reports[index - 1])}
								>
									<ArrowUp aria-hidden="true" />
								</Button>
								<Button
									variant="outline"
									size="icon-sm"
									aria-label={`Move ${report.name} down`}
									disabled={pending || index === reports.length - 1}
									onClick={() => swap(report, reports[index + 1])}
								>
									<ArrowDown aria-hidden="true" />
								</Button>
								<Button
									variant="ghost"
									size="icon-sm"
									aria-label={`Delete ${report.name}`}
									disabled={pending}
									onClick={() => navigate({ kind: "delete", report })}
								>
									<Trash2 aria-hidden="true" />
								</Button>
							</li>
						))}
					</ol>
				))}
			{panel.kind === "rename" && (
				<RenameForm
					report={panel.report}
					pending={pending}
					onCancel={() => navigate({ kind: "list" })}
					onRename={(name) =>
						rename.mutate(
							{ reportId: panel.report.id, changes: { name } },
							{
								onSuccess: (report) => {
									onRenamed(report);
									navigate({ kind: "list" });
								},
							},
						)
					}
				/>
			)}
			{panel.kind === "delete" && (
				<DialogFooter>
					<Button
						variant="outline"
						disabled={pending}
						onClick={() => navigate({ kind: "list" })}
					>
						Cancel
					</Button>
					<Button
						variant="destructive"
						disabled={pending}
						onClick={() =>
							remove.mutate(panel.report.id, {
								onSuccess: () => {
									onDeleted(panel.report.id);
									navigate({ kind: "list" });
								},
							})
						}
					>
						Confirm Delete
					</Button>
				</DialogFooter>
			)}
		</>
	);
}

function RenameForm({
	report,
	pending,
	onRename,
	onCancel,
}: {
	report: SavedReport;
	pending: boolean;
	onRename: (name: string) => void;
	onCancel: () => void;
}) {
	const [name, setName] = useState(report.name);
	return (
		<form
			className="grid gap-4"
			onSubmit={(event) => {
				event.preventDefault();
				if (pending || !name.trim()) return;
				onRename(name.trim());
			}}
		>
			<Input
				autoFocus
				aria-label="Report name"
				value={name}
				maxLength={SAVED_REPORT_NAME_MAX_LENGTH}
				readOnly={pending}
				onChange={(event) => setName(event.target.value)}
			/>
			<DialogFooter>
				<Button
					type="button"
					variant="outline"
					disabled={pending}
					onClick={onCancel}
				>
					Cancel
				</Button>
				<Button type="submit" disabled={pending || !name.trim()}>
					Save name
				</Button>
			</DialogFooter>
		</form>
	);
}

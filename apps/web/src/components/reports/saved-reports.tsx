import { Bookmark, ChevronDown, Save, Settings2 } from "lucide-react";
import { useRef, useState } from "react";
import { FIELD_LABELS } from "@/components/reports/report-filters-popover";
import { SavedReportManager } from "@/components/reports/saved-report-manager";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
	REPORT_TYPE_LABELS,
	type ReportType,
} from "@/lib/contracts/report-types";
import {
	type ReportSetup,
	SAVED_REPORT_NAME_MAX_LENGTH,
	type SavedReport,
} from "@/lib/contracts/saved-reports";
import {
	useSavedReports,
	useSaveReport,
	useUpdateSavedReport,
} from "@/lib/hooks/use-saved-reports";

type MenuProps = {
	budgetId: string;
	/** The reports the page can open; Saved Reports of other types are left out. */
	reportTypes: readonly ReportType[];
	/** The report loaded or saved last. */
	loaded: SavedReport | null;
	/** Whether the page has moved on from `loaded`. */
	modified: boolean;
	onLoad: (report: SavedReport) => void;
	/** Opens the dialog that manages them; left out for Viewers. */
	onManage?: () => void;
};

/** The command bar's menu of Saved Reports. Every Budget Role can load them. */
export function SavedReportsMenu({
	readOnly,
	onRenamed,
	onDeleted,
	...props
}: Omit<MenuProps, "onManage"> & {
	/** Whether the member is a Viewer, who can't manage them. */
	readOnly: boolean;
	onRenamed: (report: SavedReport) => void;
	onDeleted: (reportId: string) => void;
}) {
	const { budgetId, reportTypes, loaded, modified } = props;
	const [managing, setManaging] = useState(false);
	const trigger = useRef<HTMLButtonElement>(null);
	return (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger
					ref={trigger}
					render={
						<Button
							variant={loaded ? "secondary" : "outline"}
							className="max-w-full"
						/>
					}
				>
					<Bookmark aria-hidden="true" />
					{loaded ? (
						<>
							<span className="sr-only">Saved Report: </span>
							<span className="max-w-48 min-w-0 truncate" title={loaded.name}>
								{loaded.name}
							</span>
							{modified && (
								<>
									{" "}
									<Badge variant="outline">Modified</Badge>
								</>
							)}
						</>
					) : (
						"Saved Reports"
					)}
					<ChevronDown aria-hidden="true" />
				</DropdownMenuTrigger>
				<DropdownMenuContent className="w-72">
					<SavedReportItems
						{...props}
						onManage={readOnly ? undefined : () => setManaging(true)}
					/>
				</DropdownMenuContent>
			</DropdownMenu>
			{!readOnly && (
				<SavedReportManager
					budgetId={budgetId}
					reportTypes={reportTypes}
					open={managing}
					onClose={() => setManaging(false)}
					returnFocus={trigger}
					onRenamed={onRenamed}
					onDeleted={onDeleted}
				/>
			)}
		</>
	);
}

/** Mounted only while the menu is open, so each opening gets a fresh list. */
function SavedReportItems({
	budgetId,
	reportTypes,
	loaded,
	onLoad,
	onManage,
}: MenuProps) {
	const { data, isError } = useSavedReports(budgetId);
	if (!data)
		return isError ? (
			<p role="alert" className="px-1.5 py-1 text-sm text-destructive">
				Unable to load Saved Reports.
			</p>
		) : (
			<p role="status" className="px-1.5 py-1 text-sm text-muted-foreground">
				Loading Saved Reports…
			</p>
		);
	const reports = data.filter(({ reportType }) =>
		reportTypes.includes(reportType),
	);
	if (reports.length === 0)
		return <DropdownMenuItem disabled>No Saved Reports yet.</DropdownMenuItem>;
	const list = (
		<DropdownMenuRadioGroup value={loaded?.id ?? null}>
			{reports.map((report) => (
				<DropdownMenuRadioItem
					key={report.id}
					value={report.id}
					closeOnClick
					// Not the group's change event: the loaded report can be chosen
					// again, to undo changes to its setup.
					onClick={() => onLoad(report)}
				>
					<span className="min-w-0">
						<span className="block truncate" title={report.name}>
							{report.name}
						</span>{" "}
						<span className="block text-xs text-muted-foreground">
							{REPORT_TYPE_LABELS[report.reportType]}
						</span>
					</span>
				</DropdownMenuRadioItem>
			))}
		</DropdownMenuRadioGroup>
	);
	if (!onManage) return list;
	return (
		<>
			{list}
			<DropdownMenuSeparator />
			<DropdownMenuItem onClick={onManage}>
				<Settings2 aria-hidden="true" />
				Manage Saved Reports
			</DropdownMenuItem>
		</>
	);
}

/** Says which kinds of filter the loaded report came without. */
export function RemovedFiltersNotice({ report }: { report: SavedReport }) {
	if (report.removedFilters.length === 0) return null;
	const kinds = report.removedFilters.map((field) => FIELD_LABELS[field]);
	return (
		<Alert>
			<AlertTitle>Filters removed: {kinds.join(", ")}.</AlertTitle>
			<AlertDescription>
				“{report.name}” names records that are no longer in this Budget, so it
				may cover more than it was saved to cover.
			</AlertDescription>
		</Alert>
	);
}

/** Saves the page's setup over the loaded report. Not for Viewers. */
export function SaveChangesControl({
	budgetId,
	reportId,
	setup,
	modified,
	onSaved,
}: {
	budgetId: string;
	reportId: string;
	setup: ReportSetup;
	modified: boolean;
	onSaved: (report: SavedReport) => void;
}) {
	const update = useUpdateSavedReport(budgetId);
	return (
		<>
			<Button
				variant="outline"
				disabled={!modified || update.isPending}
				onClick={() =>
					update.mutate({ reportId, changes: setup }, { onSuccess: onSaved })
				}
			>
				Save changes
			</Button>
			{update.error && (
				<p role="alert" className="text-sm text-destructive">
					{update.error.message}
				</p>
			)}
		</>
	);
}

/** Names and saves the report on the page. Not for Viewers, who can't save. */
export function SaveReportControl({
	budgetId,
	setup,
	onSaved,
}: {
	budgetId: string;
	setup: ReportSetup;
	onSaved: (report: SavedReport) => void;
}) {
	const [naming, setNaming] = useState(false);
	const [name, setName] = useState("");
	const wasNaming = useRef(false);
	const save = useSaveReport(budgetId);

	function open() {
		wasNaming.current = true;
		setNaming(true);
	}
	function close() {
		if (save.isPending) return;
		save.reset();
		setName("");
		setNaming(false);
	}

	if (!naming)
		return (
			<Button
				variant="outline"
				// Closing the form puts focus back on the button that opened it.
				autoFocus={wasNaming.current}
				onClick={open}
			>
				<Save aria-hidden="true" />
				Save Report
			</Button>
		);
	return (
		<form
			aria-label="Save Report"
			className="flex min-w-0 flex-wrap items-center gap-2"
			onKeyDown={(event) => {
				if (event.key === "Escape") close();
			}}
			onSubmit={(event) => {
				event.preventDefault();
				if (save.isPending || !name.trim()) return;
				save.mutate(
					{ ...setup, name: name.trim() },
					{
						onSuccess: (report) => {
							onSaved(report);
							setName("");
							setNaming(false);
						},
					},
				);
			}}
		>
			<Input
				autoFocus
				aria-label="Report name"
				placeholder="Report name"
				className="w-48"
				value={name}
				maxLength={SAVED_REPORT_NAME_MAX_LENGTH}
				readOnly={save.isPending}
				aria-invalid={save.isError}
				onChange={(event) => setName(event.target.value)}
			/>
			<Button type="submit" disabled={save.isPending || !name.trim()}>
				Save
			</Button>
			<Button
				type="button"
				variant="ghost"
				disabled={save.isPending}
				onClick={close}
			>
				Cancel
			</Button>
			{save.error && (
				<p role="alert" className="text-sm text-destructive">
					{save.error.message}
				</p>
			)}
		</form>
	);
}

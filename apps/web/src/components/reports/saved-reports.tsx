import { Bookmark, ChevronDown, Save } from "lucide-react";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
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
import { useSavedReports, useSaveReport } from "@/lib/hooks/use-saved-reports";

type MenuProps = {
	budgetId: string;
	/** The reports the page can open; Saved Reports of other types are left out. */
	reportTypes: readonly ReportType[];
	/** The report loaded or saved last. */
	loaded: SavedReport | null;
	/** Whether the page has moved on from `loaded`. */
	modified: boolean;
	onLoad: (report: SavedReport) => void;
};

/** The command bar's menu of Saved Reports. Every Budget Role can load them. */
export function SavedReportsMenu(props: MenuProps) {
	const { loaded, modified } = props;
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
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
				<SavedReportItems {...props} />
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** Mounted only while the menu is open, so each opening gets a fresh list. */
function SavedReportItems({
	budgetId,
	reportTypes,
	loaded,
	onLoad,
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
	return (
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

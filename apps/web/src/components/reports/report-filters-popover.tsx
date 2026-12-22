import { ChevronDown, ChevronRight, ListFilter, X } from "lucide-react";
import { useState } from "react";
import {
	type ReportFilterOption,
	type ReportFilterOptionGroup,
	reportFilterKey,
	useReportFilterOptions,
} from "@/components/reports/use-report-filter-options";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import {
	Popover,
	PopoverContent,
	PopoverDescription,
	PopoverHeader,
	PopoverTitle,
	PopoverTrigger,
} from "@/components/ui/popover";
import { TAG_FILTER_MODE_LABELS } from "@/lib/contracts/common";
import {
	listReportFilters,
	NO_REPORT_FILTERS,
	REPORT_TAG_MATCH_MODES,
	type ReportFilterDimension,
	type ReportFilterEntry,
	type ReportFilterField,
	type ReportFilterRule,
	type ReportFilters,
	withReportFilter,
	withSpendFromGoal,
} from "@/lib/contracts/report-filters";
import { cn } from "@/lib/utils";

/** What the filters can narrow on one report. */
export interface ReportFilterScope {
	/** The report's name. */
	label: string;
	/** The dimensions that apply. The rest are ignored, but stay set. */
	dimensions: readonly ReportFilterDimension[];
	/** Whether the report covers Budget Accounts only, and so offers only those. */
	budgetAccountsOnly: boolean;
}

const DIMENSION_LABELS: Record<ReportFilterDimension, string> = {
	account: "Accounts",
	category: "Categories",
	flexBucket: "Flex Buckets",
	payee: "Payees",
	tag: "Tags",
	member: "Member Attribution",
	goal: "Goals",
};
/** What each kind of filter value is called. */
export const FIELD_LABELS: Record<ReportFilterField, string> = {
	accountFamilies: "Account family",
	accountIds: "Account",
	categoryGroupIds: "Category Group",
	categoryIds: "Category",
	flexBuckets: "Flex Bucket",
	payeeIds: "Payee",
	tagIds: "Tag",
	attributedUserIds: "Member Attribution",
	goalIds: "Goal",
};
const RULES = [
	{ rule: "include", label: "Include", relation: "is" },
	{ rule: "exclude", label: "Exclude", relation: "is not" },
] as const satisfies {
	rule: ReportFilterRule;
	label: string;
	relation: string;
}[];

/** The filters that apply to the report; the others are set but ignored. */
export function activeReportFilters(
	filters: ReportFilters,
	{ dimensions }: Pick<ReportFilterScope, "dimensions">,
): ReportFilterEntry[] {
	return listReportFilters(filters).filter(({ dimension }) =>
		dimensions.includes(dimension),
	);
}

type FiltersProps = {
	budgetId: string;
	scope: ReportFilterScope;
	filters: ReportFilters;
	onFiltersChange: (filters: ReportFilters) => void;
};

/** The command bar's Include/Exclude filters. Every Budget Role can use them. */
export function ReportFiltersPopover(props: FiltersProps) {
	const { scope, filters, onFiltersChange } = props;
	const activeCount = activeReportFilters(filters, scope).length;
	return (
		<Popover>
			<PopoverTrigger
				render={<Button variant={activeCount > 0 ? "secondary" : "outline"} />}
			>
				<ListFilter aria-hidden="true" />
				Filters
				{activeCount > 0 && (
					<Badge>
						{activeCount}
						<span className="sr-only"> active</span>
					</Badge>
				)}
			</PopoverTrigger>
			<PopoverContent
				align="start"
				className="max-h-(--available-height) w-96 max-w-(--available-width)"
			>
				<div className="flex items-start justify-between gap-2">
					<PopoverHeader>
						<PopoverTitle>Filters</PopoverTitle>
						<PopoverDescription>
							Exclude always wins over Include.
						</PopoverDescription>
					</PopoverHeader>
					<Button
						variant="ghost"
						size="sm"
						disabled={listReportFilters(filters).length === 0}
						// Include Spend from Goal isn't a filter, so it stays.
						onClick={() =>
							onFiltersChange(
								withSpendFromGoal(
									NO_REPORT_FILTERS,
									filters.includeSpendFromGoal === true,
								),
							)
						}
					>
						Clear all
					</Button>
				</div>
				<FilterEditor {...props} />
			</PopoverContent>
		</Popover>
	);
}

/** Mounted only while the popover is open, so its lists load on first use. */
function FilterEditor({
	budgetId,
	scope,
	filters,
	onFiltersChange,
}: FiltersProps) {
	const { data, isError } = useReportFilterOptions(budgetId, scope);
	const [search, setSearch] = useState("");
	if (!data)
		return isError ? (
			<p role="alert" className="text-destructive">
				Unable to load the filters.
			</p>
		) : (
			<p role="status">Loading filters…</p>
		);

	const term = search.trim().toLocaleLowerCase();
	const entries = listReportFilters(filters);
	const sections = data.dimensions.map((dimension) => ({
		dimension,
		applies: scope.dimensions.includes(dimension),
		groups: searchGroups(data.options[dimension], term),
		count: entries.filter((entry) => entry.dimension === dimension).length,
	}));
	return (
		<>
			{entries.length > 0 && (
				<ul
					aria-label="Selected filters"
					className="flex max-h-28 shrink-0 flex-wrap gap-1 overflow-y-auto"
				>
					{entries.map((entry) => {
						const key = reportFilterKey(entry);
						const label = FIELD_LABELS[entry.field];
						const name = data.names.get(key) ?? `Unavailable ${label}`;
						return (
							<FilterChip
								key={`${entry.rule}:${key}`}
								text={`${label} ${RULES.find(({ rule }) => rule === entry.rule)?.relation} ${name}`}
								note={
									!scope.dimensions.includes(entry.dimension)
										? `Not applicable to ${scope.label}`
										: data.names.has(key) && !data.offeredKeys.has(key)
											? `Not covered by ${scope.label}`
											: undefined
								}
								onRemove={() =>
									onFiltersChange(withReportFilter(filters, entry, null))
								}
							/>
						);
					})}
				</ul>
			)}
			<Input
				type="search"
				aria-label="Search filters"
				placeholder="Search filters"
				className="shrink-0"
				value={search}
				onChange={(event) => setSearch(event.target.value)}
			/>
			<div className="min-h-0 overflow-y-auto">
				{sections.map(({ dimension, applies, groups, count }) =>
					!applies ? (
						<div
							key={dimension}
							className="px-2.5 py-1.5 text-muted-foreground"
						>
							<p className="font-medium">{DIMENSION_LABELS[dimension]}</p>
							<p className="text-xs">Not applicable to {scope.label}</p>
						</div>
					) : (
						// Searching opens every section that has a match.
						(!term || groups.length > 0) && (
							<DimensionSection
								key={`${dimension}:${Boolean(term)}`}
								label={DIMENSION_LABELS[dimension]}
								count={count}
								defaultOpen={Boolean(term)}
								groups={groups}
								filters={filters}
								onFiltersChange={onFiltersChange}
							>
								{dimension === "goal" && groups.length === 0 && (
									<p className="px-2.5 text-muted-foreground">
										No Goals in this Budget.
									</p>
								)}
								{dimension === "tag" &&
									(groups.length > 0 ? (
										<TagMatchSwitch
											filters={filters}
											onFiltersChange={onFiltersChange}
										/>
									) : (
										<p className="px-2.5 text-muted-foreground">
											No Tags in this Budget.
										</p>
									))}
							</DimensionSection>
						)
					),
				)}
				{term &&
					!sections.some(
						({ applies, groups }) => applies && groups.length > 0,
					) && (
						<p className="px-2.5 py-1.5 text-muted-foreground">
							No matching filters.
						</p>
					)}
			</div>
		</>
	);
}

/** Options that match, under their parent; a parent that matches keeps them all. */
function searchGroups(
	groups: ReportFilterOptionGroup[],
	term: string,
): ReportFilterOptionGroup[] {
	const matches = ({ name }: ReportFilterOption) =>
		name.toLocaleLowerCase().includes(term);
	return groups
		.map((group) =>
			group.parent && matches(group.parent)
				? group
				: { ...group, options: group.options.filter(matches) },
		)
		.filter(({ options }) => options.length > 0);
}

function FilterChip({
	text,
	note,
	onRemove,
}: {
	text: string;
	note?: string;
	onRemove: () => void;
}) {
	return (
		<li
			className={cn(
				"flex max-w-full items-center gap-1 rounded-lg border py-0.5 pr-0.5 pl-2 text-xs",
				note && "border-dashed text-muted-foreground",
			)}
		>
			<div className="min-w-0">
				<p className="truncate" title={text}>
					{text}
				</p>
				{note && <p>{note}</p>}
			</div>
			<Button
				variant="ghost"
				size="icon-xs"
				aria-label={`Remove ${text}`}
				onClick={onRemove}
			>
				<X aria-hidden="true" />
			</Button>
		</li>
	);
}

/** Whether a line needs any one of the included Tags, or all of them. */
function TagMatchSwitch({
	filters,
	onFiltersChange,
}: {
	filters: ReportFilters;
	onFiltersChange: (filters: ReportFilters) => void;
}) {
	return (
		<fieldset className="space-y-1 px-2.5 py-0.5">
			<legend className="text-xs text-muted-foreground">
				Match included Tags
			</legend>
			<div className="flex gap-1">
				{REPORT_TAG_MATCH_MODES.map((mode) => (
					<Button
						key={mode}
						variant={filters.tagMatch === mode ? "default" : "outline"}
						size="xs"
						aria-pressed={filters.tagMatch === mode}
						onClick={() => onFiltersChange({ ...filters, tagMatch: mode })}
					>
						{TAG_FILTER_MODE_LABELS[mode]}
					</Button>
				))}
			</div>
		</fieldset>
	);
}

function DimensionSection({
	label,
	count,
	defaultOpen,
	groups,
	filters,
	onFiltersChange,
	children,
}: {
	label: string;
	count: number;
	defaultOpen: boolean;
	groups: ReportFilterOptionGroup[];
	filters: ReportFilters;
	onFiltersChange: (filters: ReportFilters) => void;
	/** Shown above the options. */
	children?: React.ReactNode;
}) {
	const [open, setOpen] = useState(defaultOpen);
	const Chevron = open ? ChevronDown : ChevronRight;
	const row = (option: ReportFilterOption) => (
		<OptionRow
			key={reportFilterKey(option)}
			option={option}
			filters={filters}
			onFiltersChange={onFiltersChange}
		/>
	);
	return (
		<Collapsible open={open} onOpenChange={setOpen}>
			<CollapsibleTrigger
				render={<Button variant="ghost" className="w-full justify-start" />}
			>
				<Chevron aria-hidden="true" />
				{label}
				{count > 0 && (
					<Badge variant="secondary">
						{count}
						<span className="sr-only"> selected</span>
					</Badge>
				)}
			</CollapsibleTrigger>
			<CollapsibleContent className="space-y-1 pb-2 pl-2.5">
				{children}
				{groups.map(({ parent, options }) => (
					<ul
						key={parent ? reportFilterKey(parent) : label}
						aria-label={parent?.name ?? label}
					>
						{parent && row(parent)}
						{options.map((option) => row(option))}
					</ul>
				))}
			</CollapsibleContent>
		</Collapsible>
	);
}

function OptionRow({
	option,
	filters,
	onFiltersChange,
}: {
	option: ReportFilterOption;
	filters: ReportFilters;
	onFiltersChange: (filters: ReportFilters) => void;
}) {
	const { field, value, name, status } = option;
	const isParent = field === "accountFamilies" || field === "categoryGroupIds";
	return (
		<li
			className={cn(
				"flex items-center gap-1 py-0.5",
				isParent ? "font-medium" : "pl-3",
			)}
		>
			<span className="min-w-0 flex-1 truncate" title={name}>
				{name}
			</span>
			{status && <Badge variant="outline">{status}</Badge>}
			{RULES.map(({ rule, label }) => {
				const listed: readonly (string | null)[] = filters[rule][field];
				const pressed = listed.includes(value);
				return (
					<Button
						key={rule}
						variant={
							!pressed
								? "outline"
								: rule === "include"
									? "default"
									: "destructive"
						}
						size="xs"
						aria-pressed={pressed}
						aria-label={
							value === null
								? `${label} ${name}`
								: `${label} ${FIELD_LABELS[field]} ${name}`
						}
						onClick={() =>
							onFiltersChange(
								withReportFilter(filters, option, pressed ? null : rule),
							)
						}
					>
						{label}
					</Button>
				);
			})}
		</li>
	);
}

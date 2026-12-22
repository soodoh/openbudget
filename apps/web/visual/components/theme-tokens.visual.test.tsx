import { describe, it } from "vitest";
import { CategoryRow } from "@/components/budget/category-row";
import { GoalStatusBadge } from "@/components/goals/goal-status-badge";
import { RecurringStatusBadge } from "@/components/recurring/recurring-status-badge";
import { NeedsReviewBadge } from "@/components/review/needs-review-badge";
import { TagLabel } from "@/components/tags/tag-label";
import { Badge } from "@/components/ui/badge";
import type { CategoryPlan, GridCategory } from "@/lib/contracts/budget";
import {
	GOAL_STATUSES,
	RECURRING_OCCURRENCE_STATUSES,
	TAG_COLOR_LABELS,
	TAG_COLORS,
} from "@/lib/contracts/common";
import { captureVisual } from "../capture";
import { renderVisual, type VisualTheme } from "../helpers";

// Literal class names, so Tailwind generates every token utility.
const SURFACES = [
	["background", "bg-background text-foreground"],
	["card", "bg-card text-card-foreground"],
	["popover", "bg-popover text-popover-foreground"],
	["primary", "bg-primary text-primary-foreground"],
	["secondary", "bg-secondary text-secondary-foreground"],
	["muted", "bg-muted text-muted-foreground"],
	["accent", "bg-accent text-accent-foreground"],
	["destructive", "bg-destructive text-background"],
	["destructive tint", "bg-destructive/10 text-destructive"],
	["sidebar", "bg-sidebar text-sidebar-foreground"],
	["sidebar primary", "bg-sidebar-primary text-sidebar-primary-foreground"],
	["sidebar accent", "bg-sidebar-accent text-sidebar-accent-foreground"],
] as const;

const LINES = [
	["border", "border border-border"],
	["input", "border border-input"],
	["ring", "ring-3 ring-ring"],
	["sidebar border", "border border-sidebar-border bg-sidebar"],
	["sidebar ring", "bg-sidebar ring-3 ring-sidebar-ring"],
] as const;

function TokenBoard() {
	return (
		<div className="space-y-4 text-sm">
			<div className="grid grid-cols-3 gap-3">
				{SURFACES.map(([name, className]) => (
					<div key={name} className={`rounded-lg border p-3 ${className}`}>
						<p className="font-medium">{name}</p>
						<p className="text-xs">$1,234.56 available</p>
					</div>
				))}
			</div>
			<div className="grid grid-cols-5 gap-3">
				{LINES.map(([name, className]) => (
					<div key={name} className={`rounded-lg p-3 text-xs ${className}`}>
						{name}
					</div>
				))}
			</div>
		</div>
	);
}

const plan: CategoryPlan = {
	target: {
		type: "monthly_funding",
		cadence: "monthly",
		rolloverBehavior: "set_aside",
		amount: 40000,
		dayOfWeek: null,
		dayOfMonth: null,
		intervalCount: null,
		intervalUnit: null,
		targetDate: null,
		startMonth: null,
		nextResetDate: null,
		legacyType: null,
		monthlyContribution: null,
	},
	targetProgress: null,
	targetSnoozed: false,
	scheduledOutflow: 0,
	scheduledCount: 0,
	funded: 40000,
	needed: 0,
	status: "funded",
};

function category(
	id: string,
	name: string,
	overrides: Partial<GridCategory> = {},
): GridCategory {
	return {
		id,
		name,
		sortOrder: 0,
		isHidden: false,
		assigned: 40000,
		activity: -10000,
		available: 30000,
		rollover: 0,
		notes: null,
		linkedAccountId: null,
		cashOverspent: 0,
		creditOverspent: 0,
		plan,
		...overrides,
	};
}

const categories = [
	category("funded", "Funded"),
	category("underfunded", "Underfunded", {
		available: 15000,
		plan: { ...plan, funded: 15000, needed: 25000, status: "underfunded" },
	}),
	category("upcoming", "Upcoming shortfall", {
		available: 5000,
		plan: {
			...plan,
			scheduledOutflow: 12000,
			scheduledCount: 1,
			status: "upcoming_shortfall",
		},
	}),
	category("overspent", "Overspent", {
		available: -4500,
		cashOverspent: 4500,
		plan: { ...plan, status: "overspent" },
	}),
	category("credit", "Credit overspending", {
		available: -2500,
		creditOverspent: 2500,
		plan: { ...plan, status: "overspent" },
	}),
	category("snoozed", "Snoozed", {
		plan: { ...plan, targetSnoozed: true, status: "none" },
	}),
];

const noop = () => {};

function StatusBoard() {
	return (
		<div className="w-[640px] space-y-4 text-sm">
			<div className="flex flex-wrap gap-2">
				<Badge>Default</Badge>
				<Badge variant="secondary">Secondary</Badge>
				<Badge variant="destructive">Destructive</Badge>
				<Badge variant="outline">Outline</Badge>
				<NeedsReviewBadge transactionId="t-1" />
			</div>
			<div className="flex flex-wrap gap-2">
				{GOAL_STATUSES.map((status) => (
					<GoalStatusBadge key={status} status={status} />
				))}
			</div>
			<div className="flex flex-wrap gap-2">
				{RECURRING_OCCURRENCE_STATUSES.map((status) => (
					<RecurringStatusBadge
						key={status}
						status={status}
						awaitingConfirmation={false}
					/>
				))}
				<RecurringStatusBadge status="upcoming" awaitingConfirmation />
			</div>
			<div className="flex flex-wrap gap-3">
				{TAG_COLORS.map((color) => (
					<TagLabel
						key={color}
						tag={{ name: TAG_COLOR_LABELS[color], color }}
					/>
				))}
			</div>
			<div className="rounded-lg border bg-card py-2 text-card-foreground">
				{categories.map((entry) => (
					<CategoryRow
						key={entry.id}
						category={entry}
						currency="USD"
						isSelected={entry.id === "underfunded"}
						dragDisabled={false}
						readOnly={false}
						assignmentPending={false}
						onSelect={noop}
						onToggleCheckbox={noop}
						onRename={noop}
						onAssign={noop}
						onMove={noop}
						onError={noop}
					/>
				))}
			</div>
		</div>
	);
}

const THEMES: VisualTheme[] = ["light", "dark"];

describe.each(THEMES)("%s theme tokens", (theme) => {
	it("renders the semantic color surfaces", async () => {
		const { root } = await renderVisual(<TokenBoard />, {
			theme,
			viewport: { width: 720, height: 480 },
		});

		await captureVisual(root, `tokens-${theme}`);
	});

	it.each([
		["status", false],
		["status-without-color", true],
	])("renders the %s cues", async (name, differentiateWithoutColor) => {
		const { root } = await renderVisual(<StatusBoard />, {
			theme,
			viewport: { width: 700, height: 600 },
			differentiateWithoutColor,
		});

		await captureVisual(root, `${name}-${theme}`);
	});
});

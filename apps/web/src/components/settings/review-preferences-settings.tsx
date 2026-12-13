import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import type {
	BudgetCollaborationSettings,
	BudgetSummary,
} from "@/lib/contracts/budget";
import { useUpdateBudget } from "@/lib/hooks/use-budgets";

/** Defaults the server applies to a Budget that predates a setting. */
const DEFAULTS: BudgetCollaborationSettings = {
	showAttributionOnSolo: false,
	autoFlagImported: true,
	autoFlagScheduled: true,
	autoFlagUncategorized: true,
	autoAssignReviewerFromAttribution: false,
};

const OPTIONS: {
	key: keyof BudgetCollaborationSettings;
	label: string;
	description: string;
}[] = [
	{
		key: "autoFlagImported",
		label: "Flag imported transactions for review",
		description:
			"Bank sync, CSV/OFX imports and Transaction Matches land as Needs Review.",
	},
	{
		key: "autoFlagScheduled",
		label: "Flag auto-posted scheduled transactions",
		description: "Scheduled Transactions that post themselves need review.",
	},
	{
		key: "autoFlagUncategorized",
		label: "Flag uncategorized transactions",
		description:
			"A manual entry without a Category needs review. Transfers, splits and tracking accounts are never flagged.",
	},
	{
		key: "autoAssignReviewerFromAttribution",
		label: "Assign the Reviewer from Member Attribution",
		description:
			"A flagged transaction goes to the member it is attributed to, if they can review. Transaction Rules can override this.",
	},
	{
		key: "showAttributionOnSolo",
		label: "Show Member Attribution on a single-member Budget",
		description:
			"Attribution badges and filters appear automatically once a second member joins.",
	},
];

/** Review Queue auto-flag preferences and attribution chrome; Owner and Editor edit them. */
export function ReviewPreferencesSettings({
	budget,
}: {
	budget: BudgetSummary;
}) {
	const update = useUpdateBudget(budget.id);
	const readOnly = budget.role === "viewer";
	return (
		<Card>
			<CardHeader>
				<CardTitle>
					<h2>Review Queue &amp; Attribution</h2>
				</CardTitle>
				<CardDescription>
					{readOnly
						? "Only owners and editors can change these."
						: "Choose which new transactions need review and when Member Attribution shows."}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-3">
				{OPTIONS.map(({ key, label, description }) => (
					<div key={key} className="space-y-0.5">
						<Label className="flex items-center gap-2">
							<input
								type="checkbox"
								className="size-4 accent-primary"
								checked={budget[key] ?? DEFAULTS[key]}
								disabled={readOnly || update.isPending}
								onChange={(event) =>
									update.mutate({ [key]: event.target.checked })
								}
							/>
							{label}
						</Label>
						<p className="pl-6 text-sm text-muted-foreground">{description}</p>
					</div>
				))}
				{update.error && (
					<p role="alert" className="text-destructive">
						{update.error.message}
					</p>
				)}
			</CardContent>
		</Card>
	);
}

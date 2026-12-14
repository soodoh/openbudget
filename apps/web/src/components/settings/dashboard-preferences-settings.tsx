import { RotateCcw } from "lucide-react";
import { DefaultLandingTabSelect } from "@/components/dashboard/default-landing-tab-select";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import type { BudgetSummary } from "@/lib/contracts/budget";
import {
	BUDGET_MODE_LABELS,
	DASHBOARD_LANDING_TAB_LABELS,
	type DashboardLandingTab,
} from "@/lib/contracts/common";
import { resolveDashboardLandingTab } from "@/lib/contracts/dashboard";
import {
	useDashboardPreferences,
	useResetDashboardPreferences,
	useUpdateDashboardPreferences,
} from "@/lib/hooks/use-dashboard-preferences";

export function DashboardPreferencesSettings({
	userId,
	budget,
}: {
	userId: string;
	budget: BudgetSummary;
}): React.ReactElement {
	const preferences = useDashboardPreferences(userId, budget.id);
	const updatePreferences = useUpdateDashboardPreferences(userId, budget.id);
	const resetPreferences = useResetDashboardPreferences(userId, budget.id);
	const saving = updatePreferences.isPending || resetPreferences.isPending;

	const modeDefaultTabLabel =
		DASHBOARD_LANDING_TAB_LABELS[
			resolveDashboardLandingTab("auto", budget.mode)
		];

	function handleLandingTabChange(value: DashboardLandingTab) {
		if (value === preferences.data?.defaultLandingTab) return;
		resetPreferences.reset();
		updatePreferences.mutate({ defaultLandingTab: value });
	}

	function handleReset() {
		updatePreferences.reset();
		resetPreferences.mutate();
	}

	const error = updatePreferences.error ?? resetPreferences.error;

	return (
		<Card>
			<CardHeader>
				<CardTitle>
					<h2>Dashboard &amp; Landing Tab</h2>
				</CardTitle>
				<CardDescription>
					Personal preference for this budget. Your choice applies only to your
					account and overrides the mode default when opening {budget.name}.
				</CardDescription>
			</CardHeader>
			<CardContent>
				{preferences.isPending ? (
					<p role="status" className="text-sm text-muted-foreground">
						Loading dashboard preferences…
					</p>
				) : preferences.isError || !preferences.data ? (
					<p role="alert" className="text-sm text-destructive">
						Unable to load dashboard preferences.
					</p>
				) : (
					<div className="space-y-4">
						<div className="max-w-sm space-y-1.5">
							<Label htmlFor="settings-default-landing-tab">
								Default Landing Tab
							</Label>
							<DefaultLandingTabSelect
								id="settings-default-landing-tab"
								mode={budget.mode}
								value={preferences.data.defaultLandingTab}
								disabled={saving}
								ariaDescribedBy="settings-default-landing-tab-help"
								onChange={handleLandingTabChange}
							/>
							<p
								id="settings-default-landing-tab-help"
								className="text-xs text-muted-foreground"
							>
								In {BUDGET_MODE_LABELS[budget.mode]}, Auto opens{" "}
								{modeDefaultTabLabel}.
							</p>
						</div>
						{error && (
							<p role="alert" className="text-sm text-destructive">
								{error.message}
							</p>
						)}
						{updatePreferences.isSuccess && (
							<p role="status" className="text-sm text-muted-foreground">
								Landing tab saved.
							</p>
						)}
						{resetPreferences.isSuccess && (
							<p role="status" className="text-sm text-muted-foreground">
								Dashboard preferences reset to mode defaults.
							</p>
						)}
						<div>
							<Button
								type="button"
								variant="outline"
								size="sm"
								disabled={saving}
								onClick={handleReset}
							>
								<RotateCcw />
								{resetPreferences.isPending
									? "Resetting…"
									: "Reset to Mode Defaults"}
							</Button>
						</div>
					</div>
				)}
			</CardContent>
		</Card>
	);
}

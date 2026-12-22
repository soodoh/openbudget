import { BankSyncSettingsLink } from "@/components/settings/bank-sync-settings-link";
import { DashboardPreferencesSettings } from "@/components/settings/dashboard-preferences-settings";
import { DeleteBudgetSettings } from "@/components/settings/delete-budget-settings";
import { ExportSettings } from "@/components/settings/export-settings";
import { FreshStartSettings } from "@/components/settings/fresh-start-settings";
import { GeneralSettings } from "@/components/settings/general-settings";
import { MarketDataSettingsLink } from "@/components/settings/market-data-settings-link";
import { PayeesSettingsLink } from "@/components/settings/payees-settings-link";
import { ReviewPreferencesSettings } from "@/components/settings/review-preferences-settings";
import { RulesSettingsLink } from "@/components/settings/rules-settings-link";
import { SharingSettings } from "@/components/settings/sharing-settings";
import { TagsSettings } from "@/components/settings/tags-settings";
import { useBudgets } from "@/lib/hooks/use-budgets";

export function BudgetSettings({
	budgetId,
	userId,
	signedInEmail,
}: {
	budgetId: string;
	userId: string;
	signedInEmail: string;
}) {
	const { data: budgets, isPending, isError } = useBudgets();
	const budget = budgets?.find(({ id }) => id === budgetId);
	if (isPending) return <p role="status">Loading budget…</p>;
	if (isError || !budget)
		return (
			<p role="alert" className="text-destructive">
				Unable to load this budget.
			</p>
		);

	const isOwner = budget.role === "owner";
	return (
		<div className="mx-auto max-w-4xl space-y-5">
			<div>
				<h1 className="text-2xl font-semibold">Budget Settings</h1>
				<p className="text-sm text-muted-foreground">
					Manage preferences, exports, and access for {budget.name}.
				</p>
			</div>
			<GeneralSettings budget={budget} />
			<DashboardPreferencesSettings userId={userId} budget={budget} />
			<ReviewPreferencesSettings budget={budget} />
			<TagsSettings budgetId={budget.id} role={budget.role} />
			<PayeesSettingsLink budgetId={budget.id} />
			<RulesSettingsLink budgetId={budget.id} />
			<BankSyncSettingsLink budgetId={budget.id} />
			<MarketDataSettingsLink budgetId={budget.id} />
			{isOwner && <FreshStartSettings budget={budget} />}
			<ExportSettings budgetId={budget.id} />
			<SharingSettings
				budgetId={budget.id}
				budgetName={budget.name}
				role={budget.role}
				signedInEmail={signedInEmail}
			/>
			{isOwner && <DeleteBudgetSettings budget={budget} />}
		</div>
	);
}

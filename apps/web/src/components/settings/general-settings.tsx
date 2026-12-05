import { useState } from "react";
import { CurrencySelect } from "@/components/dashboard/currency-select";
import { TimezoneSelect } from "@/components/settings/timezone-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { BudgetSummary } from "@/lib/contracts/budget";
import { BUDGET_MODE_LABELS } from "@/lib/contracts/common";
import { useUpdateBudget } from "@/lib/hooks/use-budgets";

export function GeneralSettings({ budget }: { budget: BudgetSummary }) {
	const updateBudget = useUpdateBudget(budget.id);
	const [draftName, setDraftName] = useState<string>();
	const [draftCurrency, setDraftCurrency] = useState<string>();
	const [draftTimezone, setDraftTimezone] = useState<string>();
	const name = draftName ?? budget.name;
	const currency = draftCurrency ?? budget.currency;
	const timezone = draftTimezone ?? budget.timezone;
	const isOwner = budget.role === "owner";
	const readOnly = budget.role === "viewer";
	const timezoneChanged = isOwner && timezone !== budget.timezone;
	const unchanged =
		name.trim() === budget.name &&
		currency === budget.currency &&
		!timezoneChanged;

	function save(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		if (readOnly || unchanged || !name.trim()) return;
		updateBudget.mutate(
			{
				...(name.trim() !== budget.name ? { name: name.trim() } : {}),
				...(currency !== budget.currency ? { currency } : {}),
				...(timezoneChanged ? { timezone } : {}),
			},
			{
				onSuccess: () => {
					setDraftName(undefined);
					setDraftCurrency(undefined);
					setDraftTimezone(undefined);
				},
			},
		);
	}

	return (
		<Card>
			<CardHeader>
				<CardTitle>
					<h2>General Settings</h2>
				</CardTitle>
				<CardDescription>
					{readOnly
						? "Viewers cannot change budget settings."
						: isOwner
							? "Update this budget’s name, currency, and timezone."
							: "Update this budget’s name and currency. Only owners can change the timezone."}
				</CardDescription>
			</CardHeader>
			<CardContent>
				<form className="space-y-4" onSubmit={save}>
					<div className="grid max-w-2xl gap-4 sm:grid-cols-2">
						<div className="space-y-1.5">
							<Label htmlFor="settings-name">Budget Name</Label>
							<Input
								id="settings-name"
								value={name}
								disabled={readOnly || updateBudget.isPending}
								onChange={(event) => {
									setDraftName(event.target.value);
									updateBudget.reset();
								}}
								required
							/>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="settings-currency">Currency</Label>
							<CurrencySelect
								id="settings-currency"
								value={currency}
								disabled={readOnly || updateBudget.isPending}
								onChange={(value) => {
									setDraftCurrency(value);
									updateBudget.reset();
								}}
							/>
							<p className="text-xs text-muted-foreground">
								Changing currency does not convert stored amounts at an exchange
								rate.
							</p>
						</div>
						<div className="space-y-1.5">
							<Label htmlFor="settings-timezone">Timezone</Label>
							<TimezoneSelect
								id="settings-timezone"
								value={timezone}
								disabled={!isOwner || updateBudget.isPending}
								onChange={(value) => {
									setDraftTimezone(value);
									updateBudget.reset();
								}}
							/>
							<p className="text-xs text-muted-foreground">
								{isOwner
									? "Used for scheduled transaction dates and monthly boundaries."
									: "Only budget owners can change the timezone."}
							</p>
						</div>
						<div className="space-y-1.5">
							<p className="text-sm font-medium leading-none">Budget Mode</p>
							<div className="flex flex-wrap items-center gap-2 pt-1">
								<Badge variant="secondary">
									{BUDGET_MODE_LABELS[budget.mode]}
								</Badge>
							</div>
							{isOwner ? (
								<p className="text-xs text-muted-foreground">
									<a
										href="#fresh-start"
										className="text-primary underline-offset-4 hover:underline"
									>
										Want to switch modes? Use Fresh Start
									</a>
								</p>
							) : (
								<p className="text-xs text-muted-foreground">
									Budget mode is locked after creation. Only budget owners can
									switch modes using Fresh Start.
								</p>
							)}
						</div>
					</div>
					{updateBudget.error && (
						<p role="alert" className="text-destructive">
							{updateBudget.error.message}
						</p>
					)}
					{updateBudget.isSuccess && (
						<p role="status" className="text-muted-foreground">
							Settings saved.
						</p>
					)}
					<Button
						type="submit"
						disabled={
							readOnly || unchanged || !name.trim() || updateBudget.isPending
						}
					>
						{updateBudget.isPending ? "Saving…" : "Save Changes"}
					</Button>
				</form>
			</CardContent>
		</Card>
	);
}

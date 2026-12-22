import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { BudgetModeSelector } from "@/components/budget-mode-selector";
import {
	chosenFlexBuckets,
	FreshStartFlexBucketsStep,
} from "@/components/settings/fresh-start-flex-buckets-step";
import { FreshStartInvestmentAccountsStep } from "@/components/settings/fresh-start-investment-accounts-step";
import {
	chosenRolloverBalances,
	currentRolloverBalances,
	FreshStartRolloverBalancesStep,
} from "@/components/settings/fresh-start-rollover-balances-step";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@/components/ui/card";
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
import { Label } from "@/components/ui/label";
import { showsAttribution } from "@/lib/budget-groups";
import type { BankConnectionDto } from "@/lib/contracts/bank-sync";
import type {
	BudgetSummary,
	FreshStartInput,
	FreshStartReviewStepId,
} from "@/lib/contracts/budget";
import {
	BUDGET_MODE_LABELS,
	type BudgetMode,
	type FlexBucket,
	isValidMonth,
	type Minor,
} from "@/lib/contracts/common";
import { useBankSyncOverview } from "@/lib/hooks/use-bank-sync";
import {
	useFlexBucketSuggestions,
	useFreshStartBudget,
	useFreshStartInvestmentAccounts,
	useFreshStartRolloverBalances,
} from "@/lib/hooks/use-budgets";
import { useMembers } from "@/lib/hooks/use-members";

/**
 * The review steps a Fresh Start from `sourceMode` into `targetMode` shows:
 * the mode pair's own, then any Investment Accounts, which carry over the same
 * way into either mode.
 */
function freshStartReviewSteps(
	sourceMode: BudgetMode,
	targetMode: BudgetMode,
	reviewsInvestmentAccounts: boolean,
): FreshStartReviewStepId[] {
	const steps: FreshStartReviewStepId[] = [];
	if (targetMode === "forecast")
		steps.push(
			sourceMode === "zero_based" ? "flex-buckets" : "rollover-balances",
		);
	if (reviewsInvestmentAccounts) steps.push("investment-accounts");
	return steps;
}

function getConversionPreview(
	sourceMode: BudgetMode,
	targetMode: BudgetMode,
	budgetName: string,
): {
	carriesOver: string[];
	transforms: string[];
	staysArchived: string;
	/** What happens to Goals when the Budget Mode changes (ADR-0005). */
	goalsNotice?: string;
} {
	const sharedCarryOver = [
		"Currency, timezone, and open Budget Accounts & Tracking Accounts (non-zero net balances become opening balances on the start month).",
		"Open Loan Accounts with what is still owed as the opening balance, and their APR, minimum payment, escrow and fees, and payment due day.",
		"Open Investment Accounts in their current valuation mode: with their Holdings and cash settlement balance, or as Balance Only with an opening balance.",
		"Expense Category Groups and Categories (including notes and hidden state), Tags, Payees, active Scheduled Transactions, and Import Mappings.",
		"Saved Reports. Filters on anything that doesn't carry over, such as closed accounts, are removed.",
	];

	if (sourceMode === "zero_based" && targetMode === "zero_based") {
		return {
			carriesOver: [
				...sharedCarryOver,
				"Credit Card Payment Categories (linked to cloned credit cards) and Targets; positive cash opening balances feed Ready to Assign.",
			],
			transforms: [],
			staysArchived: `Transaction history, Investment Transactions, Account Balance Snapshots, monthly assignments, and closed accounts stay archived in ${budgetName}.`,
		};
	}

	if (sourceMode === "forecast" && targetMode === "forecast") {
		return {
			carriesOver: [
				...sharedCarryOver,
				"Income Category Groups and Categories (no Credit Card Payment Categories or Targets are created).",
				"Forecast Layout, By Group and By Category settings, Flex Buckets, and Rollover settings. You choose each Rollover's starting balance before creating the budget.",
				"Active Save Up and Pay Down Goals with their Fund Allocations and linked liabilities on open accounts, including completed Goals. Save Up progress restarts from Fund Allocations, without linked transactions. A Pay Down Goal with no tracked liability left carries over with no Monthly Planned.",
			],
			transforms: [],
			staysArchived: `Transaction history, Investment Transactions, Account Balance Snapshots, monthly plans, Rollover history, archived Goals, transaction links to Goals, and closed accounts stay archived in ${budgetName}.`,
		};
	}

	if (sourceMode === "zero_based" && targetMode === "forecast") {
		return {
			carriesOver: sharedCarryOver,
			transforms: [
				"Drops Credit Card Payment Categories (and empty credit card payment groups) and Targets.",
				"Seeds a default Income Category Group (Paycheck, Interest & Dividends, Other Income).",
				"Suggests a Flex Bucket for each expense Category for you to review before creating the budget.",
				"Cloned credit card accounts become plain Budget Accounts without payment categories.",
			],
			staysArchived: `Transaction history, Investment Transactions, Account Balance Snapshots, monthly assignments, Targets, Credit Card Payment Categories, and closed accounts stay archived in ${budgetName}.`,
			goalsNotice:
				"No Goals are created for you, and Targets don't become Goals. Add Save Up and Pay Down Goals in the new budget.",
		};
	}

	return {
		carriesOver: sharedCarryOver,
		transforms: [
			"Drops Income Category Groups and Forecast-only metadata.",
			"Auto-creates 1:1 linked Credit Card Payment Categories for open credit card Budget Accounts.",
			"Positive cash opening balances route to Ready to Assign.",
			"Removes Flex Bucket and income Category filters from Saved Reports, and groups Income vs. Expense reports by Payee.",
		],
		staysArchived: `Transaction history, Investment Transactions, Account Balance Snapshots, Income Category Groups, Forecast-only metadata, and closed accounts stay archived in ${budgetName}.`,
		goalsNotice: `Goals and Fund Allocations stay archived in ${budgetName}. Zero-Based Mode has no Goals, so none are created, and Transaction Rules that link to one are turned off with a warning.`,
	};
}

export function FreshStartSettings({ budget }: { budget: BudgetSummary }) {
	const [open, setOpen] = useState(false);
	return (
		<Card id="fresh-start">
			<CardHeader>
				<CardTitle>
					<h2>Fresh Start</h2>
				</CardTitle>
				<CardDescription>
					Create a new budget in the same Budget Mode or convert to the other
					mode with your open accounts, categories, tags, payees, active
					scheduled transactions, Saved Reports, and import mappings. Current
					account balances become opening balances in the new budget, and
					Investment Accounts valued from Holdings keep their Holdings. Your
					original budget stays untouched.
				</CardDescription>
			</CardHeader>
			<CardContent>
				<Dialog open={open} onOpenChange={setOpen}>
					<DialogTrigger render={<Button variant="outline" />}>
						Fresh Start
					</DialogTrigger>
					<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
						<DialogHeader>
							<DialogTitle>Start a fresh budget</DialogTitle>
							<DialogDescription>
								This creates a separate budget without copying your transaction
								or assignment history. {budget.name} will not change.
							</DialogDescription>
						</DialogHeader>
						{open && (
							<FreshStartForm
								budget={budget}
								onCreated={() => setOpen(false)}
							/>
						)}
					</DialogContent>
				</Dialog>
			</CardContent>
		</Card>
	);
}

function FreshStartForm({
	budget,
	onCreated,
}: {
	budget: BudgetSummary;
	onCreated: () => void;
}) {
	const freshStart = useFreshStartBudget(budget.id);
	const navigate = useNavigate();
	const [name, setName] = useState(`${budget.name} Fresh Start`);
	const [month, setMonth] = useState(() => {
		const date = new Date();
		return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
	});
	const [targetMode, setTargetMode] = useState<BudgetMode>(budget.mode);
	const bankConnections = useBankSyncOverview(budget.id).data?.connections;
	const [moveBankConnections, setMoveBankConnections] = useState(false);
	const members = useMembers(budget.id).data;
	const [resetMemberAttribution, setResetMemberAttribution] = useState(false);
	const hasAttribution = showsAttribution({
		members: members ?? budget.members,
		showAttributionOnSolo: budget.showAttributionOnSolo,
	});
	const [flexBucketChoices, setFlexBucketChoices] = useState<
		Partial<Record<string, FlexBucket>>
	>({});
	const [chosenStepIndex, setStepIndex] = useState(0);
	const valid = Boolean(name.trim()) && isValidMonth(month);
	const preview = getConversionPreview(budget.mode, targetMode, budget.name);
	const isCrossMode = budget.mode !== targetMode;
	const investmentAccounts = useFreshStartInvestmentAccounts(budget.id);
	const reviewSteps = freshStartReviewSteps(
		budget.mode,
		targetMode,
		investmentAccounts.isError || Boolean(investmentAccounts.data?.length),
	);
	/**
	 * 0 is the details step; review steps follow in order. A refetch can drop the
	 * Investment Accounts step while it is open.
	 */
	const stepIndex = Math.min(chosenStepIndex, reviewSteps.length);
	const reviewStep = stepIndex > 0 ? reviewSteps[stepIndex - 1] : undefined;
	const isLastStep = stepIndex >= reviewSteps.length;
	const reviewsFlexBuckets = reviewSteps.includes("flex-buckets");
	const flexBucketSuggestions = useFlexBucketSuggestions(
		budget.id,
		reviewsFlexBuckets,
	);
	const [rolloverBalanceChoices, setRolloverBalanceChoices] = useState<
		Partial<Record<string, Minor>>
	>({});
	const reviewsRolloverBalances = reviewSteps.includes("rollover-balances");
	const rolloverBalances = useFreshStartRolloverBalances(
		budget.id,
		month,
		reviewsRolloverBalances && stepIndex > 0,
	);

	function changeMonth(next: string) {
		setMonth(next);
		// Current balances depend on the start month, so earlier choices may not.
		setRolloverBalanceChoices({});
	}

	function submit(event: React.SubmitEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!valid) return;
		if (!isLastStep) {
			setStepIndex(stepIndex + 1);
			return;
		}
		const input: FreshStartInput = {
			name: name.trim(),
			month,
			mode: targetMode,
		};
		if (moveBankConnections && bankConnections?.length) {
			input.moveBankConnections = true;
		}
		if (hasAttribution && resetMemberAttribution) {
			input.resetMemberAttribution = true;
		}
		if (reviewsFlexBuckets && flexBucketSuggestions.data) {
			input.flexBuckets = chosenFlexBuckets(
				flexBucketSuggestions.data,
				flexBucketChoices,
			);
		}
		if (reviewsRolloverBalances && rolloverBalances.data) {
			input.rolloverStartingBalances = chosenRolloverBalances(
				rolloverBalances.data,
				rolloverBalanceChoices,
			);
		}
		freshStart.mutate(input, {
			onSuccess: ({ id }) => {
				onCreated();
				void navigate({ to: "/budgets/$budgetId", params: { budgetId: id } });
			},
		});
	}

	return (
		<form className="space-y-4" onSubmit={submit}>
			{reviewStep === "flex-buckets" && (
				<FreshStartFlexBucketsStep
					suggestions={flexBucketSuggestions.data ?? []}
					choices={flexBucketChoices}
					onChoose={(categoryId, bucket) =>
						setFlexBucketChoices((current) => ({
							...current,
							[categoryId]: bucket,
						}))
					}
					isLoading={flexBucketSuggestions.isPending}
					error={flexBucketSuggestions.error?.message}
				/>
			)}
			{reviewStep === "rollover-balances" && (
				<FreshStartRolloverBalancesStep
					balances={rolloverBalances.data ?? []}
					choices={rolloverBalanceChoices}
					onChoose={(key, balance) =>
						setRolloverBalanceChoices((current) => ({
							...current,
							[key]: balance,
						}))
					}
					onUseCurrent={() =>
						setRolloverBalanceChoices(
							currentRolloverBalances(rolloverBalances.data ?? []),
						)
					}
					currency={budget.currency}
					isLoading={rolloverBalances.isPending}
					error={rolloverBalances.error?.message}
				/>
			)}
			{reviewStep === "investment-accounts" && (
				<FreshStartInvestmentAccountsStep
					accounts={investmentAccounts.data ?? []}
					budgetName={budget.name}
					currency={budget.currency}
					error={investmentAccounts.error?.message}
				/>
			)}
			{stepIndex === 0 && (
				<FreshStartDetails
					budget={budget}
					name={name}
					onNameChange={setName}
					month={month}
					onMonthChange={changeMonth}
					targetMode={targetMode}
					onTargetModeChange={setTargetMode}
					preview={preview}
					isCrossMode={isCrossMode}
				/>
			)}
			{stepIndex === 0 && bankConnections && bankConnections.length > 0 && (
				<MoveBankConnectionsOption
					budgetName={budget.name}
					connections={bankConnections}
					checked={moveBankConnections}
					onCheckedChange={setMoveBankConnections}
				/>
			)}
			{stepIndex === 0 && hasAttribution && (
				<ResetMemberAttributionOption
					memberCount={members?.length ?? budget.members?.length ?? 1}
					checked={resetMemberAttribution}
					onCheckedChange={setResetMemberAttribution}
				/>
			)}
			{freshStart.error && (
				<p role="alert" className="text-destructive">
					{freshStart.error.message}
				</p>
			)}
			<DialogFooter showCloseButton>
				{stepIndex > 0 && (
					<Button
						type="button"
						variant="outline"
						onClick={() => setStepIndex(stepIndex - 1)}
					>
						Back
					</Button>
				)}
				<Button
					type="submit"
					disabled={
						!valid ||
						freshStart.isPending ||
						// Until these load, it isn't known whether they need a review.
						investmentAccounts.isPending
					}
				>
					{!isLastStep
						? "Next"
						: freshStart.isPending
							? "Creating…"
							: "Create Fresh Budget"}
				</Button>
			</DialogFooter>
		</form>
	);
}

function FreshStartDetails({
	budget,
	name,
	onNameChange,
	month,
	onMonthChange,
	targetMode,
	onTargetModeChange,
	preview,
	isCrossMode,
}: {
	budget: BudgetSummary;
	name: string;
	onNameChange: (name: string) => void;
	month: string;
	onMonthChange: (month: string) => void;
	targetMode: BudgetMode;
	onTargetModeChange: (mode: BudgetMode) => void;
	preview: ReturnType<typeof getConversionPreview>;
	isCrossMode: boolean;
}) {
	return (
		<>
			<div className="space-y-1.5">
				<Label htmlFor="fresh-budget-name">New Budget Name</Label>
				<Input
					id="fresh-budget-name"
					value={name}
					onChange={(event) => onNameChange(event.target.value)}
					required
				/>
			</div>
			<div className="space-y-1.5">
				<Label htmlFor="fresh-budget-month">Start Month</Label>
				<Input
					id="fresh-budget-month"
					type="month"
					placeholder="YYYY-MM"
					value={month}
					onChange={(event) => onMonthChange(event.target.value)}
					required
				/>
			</div>
			<BudgetModeSelector
				value={targetMode}
				onChange={onTargetModeChange}
				name="fresh-start-mode"
				legend="Target Budget Mode"
				currentMode={budget.mode}
			/>
			<section
				aria-label="Conversion preview"
				className="space-y-2.5 rounded-lg border bg-muted/40 p-3 text-xs"
			>
				<div>
					<p className="font-medium text-foreground">Carries over</p>
					<ul className="mt-1 list-disc space-y-1 pl-4 text-muted-foreground">
						{preview.carriesOver.map((item) => (
							<li key={item}>{item}</li>
						))}
					</ul>
				</div>
				{isCrossMode && preview.transforms.length > 0 && (
					<div>
						<p className="font-medium text-foreground">
							Transforms for {BUDGET_MODE_LABELS[targetMode]}
						</p>
						<ul className="mt-1 list-disc space-y-1 pl-4 text-muted-foreground">
							{preview.transforms.map((item) => (
								<li key={item}>{item}</li>
							))}
						</ul>
					</div>
				)}
				{preview.goalsNotice && (
					<p
						role="note"
						className="rounded-md border border-foreground/20 bg-background p-2 font-medium text-foreground"
					>
						{preview.goalsNotice}
					</p>
				)}
				<div>
					<p className="font-medium text-foreground">Stays archived</p>
					<p className="mt-1 text-muted-foreground">{preview.staysArchived}</p>
				</div>
			</section>
		</>
	);
}

function ResetMemberAttributionOption({
	memberCount,
	checked,
	onCheckedChange,
}: {
	memberCount: number;
	checked: boolean;
	onCheckedChange: (checked: boolean) => void;
}) {
	return (
		<div className="space-y-1">
			<Label className="flex items-center gap-2">
				<input
					type="checkbox"
					className="size-4 accent-primary"
					checked={checked}
					onChange={(event) => onCheckedChange(event.target.checked)}
				/>
				Reset account Member Attribution to Shared
			</Label>
			<p className="text-sm text-muted-foreground">
				{checked
					? "Every account starts Shared. Transaction Rules that name a member's attribution are turned off with a warning, and Saved Reports lose their filters for members."
					: memberCount > 1
						? `All ${memberCount} members and their roles carry over, and each open account keeps its Member Attribution.`
						: "Each open account keeps its Member Attribution."}
			</p>
		</div>
	);
}

function MoveBankConnectionsOption({
	budgetName,
	connections,
	checked,
	onCheckedChange,
}: {
	budgetName: string;
	connections: readonly BankConnectionDto[];
	checked: boolean;
	onCheckedChange: (checked: boolean) => void;
}) {
	const names = connections.map((connection) => connection.displayName);
	return (
		<div className="space-y-1">
			<Label className="flex items-center gap-2">
				<input
					type="checkbox"
					className="size-4 accent-primary"
					checked={checked}
					onChange={(event) => onCheckedChange(event.target.checked)}
				/>
				Move bank connections to the new budget
			</Label>
			<p className="text-sm text-muted-foreground">
				{checked
					? `${names.join(", ")} and their linked open accounts move to the copied accounts, so only the new budget syncs. Links to closed accounts are removed, and rows already in the opening balances are not imported again.`
					: `Accounts are copied unlinked, and ${budgetName} keeps its Bank Connections and keeps syncing.`}
			</p>
		</div>
	);
}

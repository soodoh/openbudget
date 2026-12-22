import {
	BUDGET_MODE_LABELS,
	FORECAST_LAYOUT_LABELS,
	isInvestmentAccountType,
	isLoanAccountType,
	isOffBudgetOnlyAccountType,
} from "@/lib/contracts/common";
import type {
	MigrationPreview,
	MigrationSourceId,
	MigrationWarning,
} from "@/lib/contracts/migration";
import type { NormalizedBudgetImport } from "./normalized-import";
import type { MigrationPreviewMetadata } from "./source-adapter";
import { importedBalances } from "./validate";

/** A parsed, validated source payload, ready to preview or commit. */
export interface StagedMigrationImport {
	source: MigrationSourceId;
	data: NormalizedBudgetImport | null;
	warnings: MigrationWarning[];
	/** How the adapter read the source when it isn't the current format. */
	sourceFormat: string | null;
	previewMetadata?: MigrationPreviewMetadata;
	/** Blocking: when not empty the commit refuses the import. */
	errors: string[];
}

function modeSummary(
	source: MigrationSourceId,
	data: NormalizedBudgetImport,
): string {
	const { mode, forecastLayout } = data.budget;
	const label =
		mode === "forecast"
			? `${BUDGET_MODE_LABELS.forecast} (${FORECAST_LAYOUT_LABELS[forecastLayout]})`
			: BUDGET_MODE_LABELS[mode];
	if (source === "ynab") {
		const reason =
			mode === "zero_based"
				? "default for YNAB imports"
				: "chosen in this Preview";
		return `${label} (${reason}). To switch modes later, use Fresh Start.`;
	}
	if (source === "monarch") {
		const reason =
			mode === "forecast"
				? "default for Monarch Money"
				: "chosen in this Preview";
		return `${label} (${reason}). To switch modes later, use Fresh Start.`;
	}
	return `${label}, as in the imported file. To switch modes later, use Fresh Start.`;
}

/** The Parse & Stage preview of a staged import. Pure: writes nothing. */
export function buildMigrationPreview({
	source,
	data,
	warnings,
	sourceFormat,
	previewMetadata,
	errors,
}: StagedMigrationImport): MigrationPreview {
	if (!data)
		return {
			source,
			canCommit: false,
			errors,
			warnings,
			sourceFormat: null,
			budget: null,
			modeSummary: null,
			counts: null,
			accounts: [],
			categoryGroups: [],
			tags: [],
			memberAttribution: [],
			transferPairing: null,
			flagTagMappings: [],
		};

	const totals = importedBalances(data);
	const accounts = [...data.accounts]
		.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
		.map((account) => {
			const { balance, transactionCount } = totals.get(account.ref) ?? {
				balance: 0,
				transactionCount: 0,
			};
			const metadata = previewMetadata?.accounts?.get(account.ref);
			return {
				ref: account.ref,
				name: account.name,
				type: account.type,
				sourceAccountType: metadata?.sourceAccountType ?? null,
				canOverrideAsCreditCard: metadata?.canOverrideAsCreditCard ?? false,
				openingAnchor: metadata?.openingAnchor ?? null,
				family: isInvestmentAccountType(account.type)
					? ("investment" as const)
					: isLoanAccountType(account.type)
						? ("loan" as const)
						: isOffBudgetOnlyAccountType(account.type)
							? ("tracking" as const)
							: ("budget" as const),
				onBudget: account.onBudget,
				closed: account.closed,
				transactionCount,
				balance,
				sourceBalance: account.sourceBalance,
				matches:
					account.sourceBalance === null || account.sourceBalance === balance,
			};
		});
	const categoriesByGroup = new Map<
		string,
		Array<{
			ref: string;
			name: string;
			flexBucket: (typeof data.categories)[number]["flexBucket"];
			sortOrder: number;
		}>
	>();
	for (const cat of data.categories) {
		const list = categoriesByGroup.get(cat.groupRef) ?? [];
		list.push({
			ref: cat.ref,
			name: cat.name,
			flexBucket: cat.flexBucket,
			sortOrder: cat.sortOrder,
		});
		categoriesByGroup.set(cat.groupRef, list);
	}
	const categoryGroups = [...data.categoryGroups]
		.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
		.map((group) => ({
			ref: group.ref,
			name: group.name,
			kind: group.kind,
			categories: (categoriesByGroup.get(group.ref) ?? [])
				.sort(
					(a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
				)
				.map(({ ref, name, flexBucket }) => ({ ref, name, flexBucket })),
		}));
	const tags = [...data.tags]
		.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
		.map(({ name, color }) => ({ name, color }));
	const splits = data.transactions.flatMap((tx) => tx.splits);
	const plainTransfers = data.transactions.filter(
		(tx) =>
			tx.transferRef !== null &&
			tx.splits.length === 0 &&
			!splits.some(({ transferRef }) => transferRef === tx.ref),
	).length;

	return {
		source,
		canCommit: errors.length === 0,
		errors,
		warnings,
		sourceFormat,
		budget: {
			name: data.budget.name,
			currency: data.budget.currency,
			mode: data.budget.mode,
			timezone: data.budget.timezone,
			forecastLayout: data.budget.forecastLayout,
		},
		modeSummary: modeSummary(source, data),
		counts: {
			accounts: accounts.length,
			budgetAccounts: accounts.filter(({ family }) => family === "budget")
				.length,
			investmentAccounts: accounts.filter(
				({ family }) => family === "investment",
			).length,
			loanAccounts: accounts.filter(({ family }) => family === "loan").length,
			trackingAccounts: accounts.filter(({ family }) => family === "tracking")
				.length,
			closedAccounts: accounts.filter(({ closed }) => closed).length,
			categoryGroups: data.categoryGroups.length,
			categories: data.categories.length,
			payees: data.payees.length,
			tags: data.tags.length,
			transactions: data.transactions.length,
			splits: splits.length,
			transfers:
				plainTransfers / 2 +
				splits.filter(({ transferRef }) => transferRef !== null).length,
			assignedMonths: new Set(data.assignments.map(({ month }) => month)).size,
			plannedMonths: new Set(data.plannedEntries.map(({ month }) => month))
				.size,
			plannedEntries: data.plannedEntries.length,
			targets: data.targets.length,
			targetSnoozes: data.targetSnoozes.length,
			scheduledTransactions: data.scheduledTransactions.length,
			balanceSnapshots: data.balanceSnapshots.length,
			investmentHoldings: data.investmentHoldings.length,
			investmentTransactions: data.investmentTransactions.length,
			transactionRules: data.transactionRules.length,
			focusedViews: data.focusedViews.length,
			importMappings: data.importMappings.length,
		},
		accounts,
		categoryGroups,
		tags,
		memberAttribution: previewMetadata?.memberAttribution ?? [],
		transferPairing: previewMetadata?.transferPairing ?? null,
		flagTagMappings: previewMetadata?.flagTagMappings ?? [],
	};
}

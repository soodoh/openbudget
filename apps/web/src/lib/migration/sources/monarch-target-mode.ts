import {
	CATEGORY_GROUP_KIND_LABELS,
	crossBoundaryTransferRequiresCategory,
	isCrossBoundaryTransfer,
} from "@/lib/contracts/common";
import {
	BUDGETING_SCOPE_NOT_CONFIGURED,
	FLEX_BUCKET_NOT_CONFIGURED,
	ROLLOVER_NOT_CONFIGURED,
} from "@/lib/contracts/forecast";
import type { MigrationWarning } from "@/lib/contracts/migration";
import type {
	NormalizedBudgetImport,
	NormalizedCategory,
	NormalizedCategoryGroup,
	NormalizedTransaction,
} from "../normalized-import";

const CC_PAYMENT_GROUP_REF = "cc-payments";

function count(total: number, singular: string, plural: string): string {
	return `${total} ${total === 1 ? singular : plural}`;
}

/** The `cc_payment` group with one linked Category per on-budget credit card. */
function creditCardPayments(
	accounts: NormalizedBudgetImport["accounts"],
	sortOrder: number,
): { groups: NormalizedCategoryGroup[]; categories: NormalizedCategory[] } {
	const cards = accounts.filter(
		({ type, onBudget }) => type === "credit_card" && onBudget,
	);
	if (cards.length === 0) return { groups: [], categories: [] };
	return {
		groups: [
			{
				ref: CC_PAYMENT_GROUP_REF,
				name: CATEGORY_GROUP_KIND_LABELS.cc_payment,
				kind: "cc_payment",
				sortOrder,
				isHidden: false,
				budgetingScope: BUDGETING_SCOPE_NOT_CONFIGURED,
				flexBucket: FLEX_BUCKET_NOT_CONFIGURED,
				rollover: { ...ROLLOVER_NOT_CONFIGURED },
			},
		],
		categories: cards.map((card, index) => ({
			ref: `cc-payment:${card.ref}`,
			groupRef: CC_PAYMENT_GROUP_REF,
			name: card.name,
			sortOrder: index,
			isHidden: false,
			notes: null,
			flexBucket: FLEX_BUCKET_NOT_CONFIGURED,
			rollover: { ...ROLLOVER_NOT_CONFIGURED },
			linkedAccountRef: card.ref,
		})),
	};
}

/**
 * Converts a staged Forecast Mode Monarch import to **Zero-Based Mode**
 * (ADR-0001: the mode is chosen at creation; ADR-0002: Forecast-only metadata
 * never enters a Zero-Based Budget). Omits **Planned** and income **Category
 * Groups**, whose transactions go to **Ready to Assign**, resets Forecast
 * settings, adds a **Credit Card Payment Category** per credit card, and
 * unpairs cross-boundary transfers without the Category this mode requires.
 * Everything else, such as opening entries and **Account Balance Snapshots**,
 * is kept. Pure: returns a new IR. It covers only the fields the Monarch
 * adapter fills, which excludes splits and Payee default Categories.
 */
export function convertMonarchToZeroBased(data: NormalizedBudgetImport): {
	data: NormalizedBudgetImport;
	warnings: MigrationWarning[];
} {
	const warnings: MigrationWarning[] = [];
	if (data.plannedEntries.length > 0)
		warnings.push({
			code: "monarch_zero_based_planned_omitted",
			message: `The Budget CSV's Planned amounts apply only to Forecast Mode, so ${count(data.plannedEntries.length, "Planned entry", "Planned entries")} won't be imported.`,
		});

	const accountsByRef = new Map(data.accounts.map((a) => [a.ref, a]));
	const isOnBudget = ({ accountRef }: NormalizedTransaction) =>
		accountsByRef.get(accountRef)?.onBudget ?? false;

	const incomeGroups = data.categoryGroups.filter(
		({ kind }) => kind === "income",
	);
	const incomeGroupRefs = new Set(incomeGroups.map(({ ref }) => ref));
	const incomeCategoryRefs = new Set(
		data.categories
			.filter(({ groupRef }) => incomeGroupRefs.has(groupRef))
			.map(({ ref }) => ref),
	);
	const isIncome = ({ categoryRef }: NormalizedTransaction) =>
		categoryRef !== null && incomeCategoryRefs.has(categoryRef);
	if (incomeGroups.length > 0) {
		const moved = data.transactions.filter(
			(tx) => isIncome(tx) && isOnBudget(tx),
		).length;
		warnings.push({
			code: "monarch_zero_based_income_omitted",
			message: `Zero-Based Mode has no income Category Groups, so ${incomeGroups.map(({ name }) => `"${name}"`).join(", ")} won't be imported. ${count(moved, "income transaction goes", "income transactions go")} to Ready to Assign.`,
		});
	}

	let transactions = data.transactions.map((tx) =>
		isIncome(tx) ? { ...tx, categoryRef: null } : tx,
	);
	const transactionsByRef = new Map(transactions.map((tx) => [tx.ref, tx]));
	const needsUnpairing = (tx: NormalizedTransaction): boolean => {
		const other =
			tx.transferRef === null
				? undefined
				: transactionsByRef.get(tx.transferRef);
		const account = accountsByRef.get(tx.accountRef);
		const otherAccount = other && accountsByRef.get(other.accountRef);
		if (!other || !account || !otherAccount) return false;
		return (
			crossBoundaryTransferRequiresCategory("zero_based") &&
			isCrossBoundaryTransfer(account, otherAccount) &&
			(account.onBudget ? tx : other).categoryRef === null
		);
	};
	const unpairedRefs = new Set(
		transactions.filter(needsUnpairing).map(({ ref }) => ref),
	);
	if (unpairedRefs.size > 0) {
		transactions = transactions.map((tx) =>
			unpairedRefs.has(tx.ref) ? { ...tx, transferRef: null } : tx,
		);
		const pairs = unpairedRefs.size / 2;
		warnings.push({
			code: "monarch_zero_based_transfers_unpaired",
			message: `Zero-Based Mode requires a Category on a transfer between a Budget Account and an off-budget account. ${count(pairs, "transfer has", "transfers have")} none, so ${pairs === 1 ? "its" : "their"} two sides will import as separate uncategorized transactions, and the Budget Account side counts toward Ready to Assign.`,
		});
	}

	const groups = data.categoryGroups.filter(({ kind }) => kind !== "income");
	const cards = creditCardPayments(data.accounts, groups.length);
	const converted: NormalizedBudgetImport = {
		...data,
		budget: {
			...data.budget,
			mode: "zero_based",
			forecastLayout: "flex",
			flexLayoutInitialized: false,
			flexBudgetRollover: { ...ROLLOVER_NOT_CONFIGURED },
		},
		categoryGroups: [
			...groups.map((group, sortOrder) => ({
				...group,
				sortOrder,
				budgetingScope: BUDGETING_SCOPE_NOT_CONFIGURED,
				flexBucket: FLEX_BUCKET_NOT_CONFIGURED,
				rollover: { ...ROLLOVER_NOT_CONFIGURED },
			})),
			...cards.groups,
		],
		categories: [
			...data.categories
				.filter(({ ref }) => !incomeCategoryRefs.has(ref))
				.map((category) => ({
					...category,
					flexBucket: FLEX_BUCKET_NOT_CONFIGURED,
					rollover: { ...ROLLOVER_NOT_CONFIGURED },
				})),
			...cards.categories,
		],
		transactions,
		plannedEntries: [],
	};
	return { data: converted, warnings };
}

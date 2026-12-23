import { autoSplitRuleIssues } from "@/lib/auto-split";
import { referenceMonthlyIncomeModeRefusal } from "@/lib/contracts/budget";
import {
	accountInvestmentSettingsRefusal,
	accountOnBudgetRefusal,
	BUDGET_MODE_LABELS,
	type BudgetMode,
	type CategoryGroupKind,
	categoryGroupKindRefusal,
	isInvestmentAccountType,
	isValidDay,
	isValidMonth,
	isValidReferenceMonthlyIncome,
	isValidTimezone,
	linkedAccountModeRefusal,
	REFERENCE_MONTHLY_INCOME_INVALID_MESSAGE,
	TARGET_CADENCE_LABELS,
} from "@/lib/contracts/common";
import { saveFocusedViewInput } from "@/lib/contracts/focused-views";
import {
	budgetingScopeModeRefusal,
	canHoldForecastPlanned,
	flexBucketModeRefusal,
	flexLayoutInitializedModeRefusal,
	forecastLayoutModeRefusal,
	forecastPlanTargetKey,
	isForecastExpenseGroup,
	isSameForecastPlanTarget,
	moveRolloverInput,
	rolloverModeRefusal,
	setForecastPlannedInput,
} from "@/lib/contracts/forecast";
import {
	createHoldingInputSchema,
	manualPriceRefusal,
} from "@/lib/contracts/investments";
import {
	loanPairingModeRefusal,
	pairedAccountRefusal,
	pairedCategoryRefusal,
	pairedTargetRefusal,
} from "@/lib/contracts/loan-pairing";
import {
	cardTermsRefusal,
	cardTermsSchema,
	loanTermsRefusal,
	loanTermsSchema,
} from "@/lib/contracts/loans";
import {
	canFundCardPayoff,
	importMappingProblem,
	scheduleDateProblem,
	scheduleSplitProblem,
} from "@/lib/contracts/planning";
import { occurrenceLinkProblem } from "@/lib/contracts/recurring";
import { storedTransactionRuleSchema } from "@/lib/contracts/transaction-rules";
import { isSupportedCurrency } from "@/lib/currency";
import { investmentTransactionRecordRefusal } from "@/lib/investments/transaction-engine";
import { isAcceptedTargetDefinition } from "@/lib/planning/target-definition";
import {
	isRowReference,
	listRuleReferences,
} from "@/lib/transaction-rule-references";
import {
	type NormalizedAccount,
	type NormalizedBudgetImport,
	type NormalizedPlanTarget,
	type NormalizedTransaction,
	resolvePlanTarget,
} from "./normalized-import";

const MAX_REPORTED_ERRORS = 20;

/** What `AccountService` would refuse about an account's loan terms, or null. */
function loanTermsProblem({
	type,
	loanTerms,
}: NormalizedAccount): string | null {
	if (loanTerms !== null) {
		const parsed = loanTermsSchema.safeParse(loanTerms);
		if (!parsed.success) return parsed.error.issues[0].message;
	}
	return loanTermsRefusal(type, loanTerms);
}

/** What `AccountService` would refuse about an account's card terms, or null. */
function cardTermsProblem({
	type,
	onBudget,
	cardTerms = null,
}: NormalizedAccount): string | null {
	if (cardTerms !== null) {
		const parsed = cardTermsSchema.safeParse(cardTerms);
		if (!parsed.success) {
			const [{ path, message }] = parsed.error.issues;
			return `${path.join(".")}: ${message}`;
		}
	}
	return cardTermsRefusal(type, onBudget, cardTerms);
}

/** A Category Group kind rule for plan targets, with the wording of its refusal. */
interface CategoryKindRule {
	isAllowedKind: (kind: CategoryGroupKind) => boolean;
	describeRefusal: (categoryName: string) => string;
}

/**
 * Checks the IR's internal consistency before anything is written: refs are
 * unique and resolve, splits add up, transfers point back at each other,
 * nothing would break a unique index, sections only the other Budget Mode uses
 * are empty, Budget settings the Budget Mode can't hold are unset, and
 * Assigned, Planned, Move/Reset Rollover, Target, Target Snooze, Scheduled
 * Transaction, Investment Transaction, Account Balance Snapshot, Transaction
 * Rule, Focused View and import mapping rows pass the owning service's rules.
 * Returns the problems found (empty when the IR can be committed).
 * Source-independent: adapters only map fields. The README lists the checks.
 */
export function validateNormalizedImport(
	data: NormalizedBudgetImport,
): string[] {
	const errors: string[] = [];
	const fail = (message: string) => errors.push(message);

	if (!isSupportedCurrency(data.budget.currency))
		fail(`The currency ${data.budget.currency} isn't supported.`);
	if (!isValidTimezone(data.budget.timezone))
		fail(`The timezone ${data.budget.timezone} isn't valid.`);

	const refs = <T extends { ref: string }>(rows: T[], label: string) => {
		const byRef = new Map<string, T>();
		for (const row of rows) {
			if (byRef.has(row.ref)) fail(`Two ${label} share the id ${row.ref}.`);
			byRef.set(row.ref, row);
		}
		return byRef;
	};
	const accounts = refs(data.accounts, "accounts");
	const groups = refs(data.categoryGroups, "Category Groups");
	const categories = refs(data.categories, "Categories");
	const payees = refs(data.payees, "Payees");
	const tags = refs(data.tags, "Tags");
	const transactions = refs(data.transactions, "transactions");
	refs(
		data.transactions.flatMap(({ splits }) => splits),
		"split lines",
	);
	const schedules = refs(data.scheduledTransactions, "Scheduled Transactions");
	refs(
		data.scheduledTransactions.flatMap(({ splits }) => splits),
		"Scheduled Transaction split lines",
	);

	const requireRef = (
		map: ReadonlyMap<string, unknown>,
		ref: string | null,
		owner: string,
		kind: string,
	) => {
		if (ref !== null && !map.has(ref))
			fail(`${owner} refers to a missing ${kind} (${ref}).`);
	};

	const failRefusals = (owner: string, refusals: (string | null)[]) => {
		for (const refusal of refusals)
			if (refusal !== null) fail(`${owner}: ${refusal}`);
	};
	const mode = data.budget.mode;

	failRefusals("The Budget", [
		// null means "unset", which every Budget Mode can hold.
		data.budget.referenceMonthlyIncome === null
			? null
			: referenceMonthlyIncomeModeRefusal(mode),
		isValidReferenceMonthlyIncome(data.budget.referenceMonthlyIncome)
			? null
			: REFERENCE_MONTHLY_INCOME_INVALID_MESSAGE,
		forecastLayoutModeRefusal(mode, data.budget.forecastLayout),
		flexLayoutInitializedModeRefusal(mode, data.budget.flexLayoutInitialized),
	]);
	for (const group of data.categoryGroups)
		failRefusals(`Category Group "${group.name}"`, [
			categoryGroupKindRefusal(mode, group.kind),
			budgetingScopeModeRefusal(mode, group.budgetingScope),
			flexBucketModeRefusal(mode, group.flexBucket),
			rolloverModeRefusal(mode, group.rollover),
		]);
	failRefusals("The Flex Budget", [
		rolloverModeRefusal(mode, data.budget.flexBudgetRollover),
	]);
	for (const account of data.accounts) {
		failRefusals(`Account "${account.name}"`, [
			accountOnBudgetRefusal(account.type, account.onBudget),
			accountInvestmentSettingsRefusal(account.type, {
				valuationMode: account.valuationMode,
				cashSettlementBalance: account.cashSettlementBalance,
			}),
			loanTermsProblem(account),
			cardTermsProblem(account),
		]);
	}

	const linkedAccounts = new Set<string>();
	for (const cat of data.categories) {
		const owner = `Category "${cat.name}"`;
		requireRef(groups, cat.groupRef, owner, "Category Group");
		requireRef(accounts, cat.linkedAccountRef, owner, "account");
		failRefusals(owner, [
			cat.linkedAccountRef === null ? null : linkedAccountModeRefusal(mode),
			flexBucketModeRefusal(mode, cat.flexBucket),
			rolloverModeRefusal(mode, cat.rollover),
		]);
		if (cat.linkedAccountRef !== null) {
			if (linkedAccounts.has(cat.linkedAccountRef))
				fail(
					`Two Categories pay the same credit card (${cat.linkedAccountRef}).`,
				);
			linkedAccounts.add(cat.linkedAccountRef);
		}
	}
	for (const p of data.payees)
		requireRef(categories, p.autoCategoryRef, `Payee "${p.name}"`, "Category");

	const tagNames = new Set<string>();
	for (const t of data.tags) {
		if (tagNames.has(t.name)) fail(`Two Tags are named "${t.name}".`);
		tagNames.add(t.name);
	}

	const accountKeys = new Set<string>();
	const uniquePerAccount = (
		tx: NormalizedTransaction,
		field: "importId" | "externalTransactionId",
	) => {
		const value = tx[field];
		if (value === null) return;
		const key = `${field}\u0000${tx.accountRef}\u0000${value}`;
		if (accountKeys.has(key))
			fail(`Two transactions in one account share the ${field} ${value}.`);
		accountKeys.add(key);
	};

	for (const tx of data.transactions) {
		const owner = `Transaction ${tx.ref}`;
		if (!isValidDay(tx.date)) fail(`${owner} has an invalid date ${tx.date}.`);
		requireRef(accounts, tx.accountRef, owner, "account");
		requireRef(payees, tx.payeeRef, owner, "Payee");
		requireRef(categories, tx.categoryRef, owner, "Category");
		requireRef(
			categories,
			tx.transferPairSnapshot?.categoryRef ?? null,
			owner,
			"Category",
		);
		requireRef(schedules, tx.scheduleRef, owner, "Scheduled Transaction");
		for (const tagRef of tx.tagRefs) requireRef(tags, tagRef, owner, "Tag");
		uniquePerAccount(tx, "importId");
		uniquePerAccount(tx, "externalTransactionId");

		if (tx.transferRef !== null) {
			const other = transactions.get(tx.transferRef);
			if (!other)
				requireRef(transactions, tx.transferRef, owner, "transaction");
			else if (
				other.transferRef !== tx.ref &&
				!other.splits.some(({ transferRef }) => transferRef === tx.ref)
			)
				fail(`${owner}'s transfer counterpart doesn't point back at it.`);
		}

		if (tx.splits.length > 0) {
			const total = tx.splits.reduce((sum, { amount }) => sum + amount, 0);
			if (total !== tx.amount)
				fail(`${owner}'s split lines don't add up to its amount.`);
		}
		for (const split of tx.splits) {
			const lineOwner = `Split line ${split.ref}`;
			requireRef(payees, split.payeeRef, lineOwner, "Payee");
			requireRef(categories, split.categoryRef, lineOwner, "Category");
			for (const tagRef of split.tagRefs)
				requireRef(tags, tagRef, lineOwner, "Tag");
			if (split.transferRef === null) continue;
			const counterpart = transactions.get(split.transferRef);
			if (!counterpart)
				requireRef(transactions, split.transferRef, lineOwner, "transaction");
			else if (counterpart.transferRef !== tx.ref)
				fail(`${lineOwner}'s transfer counterpart doesn't point back at it.`);
		}
	}

	const requireMonth = (month: string, owner: string) => {
		if (!isValidMonth(month)) fail(`${owner} has an invalid month ${month}.`);
	};
	/**
	 * The Budget Mode gate the owning services apply: a section only one mode
	 * uses must be empty in a backup of the other mode. Returns whether the
	 * section's rows belong, so their own checks run only then.
	 */
	const modeAllows = (
		rows: readonly unknown[],
		mode: BudgetMode,
		what: string,
	) => {
		if (data.budget.mode === mode) return true;
		if (rows.length > 0)
			fail(
				`This ${BUDGET_MODE_LABELS[data.budget.mode]} Budget has ${what}, which only ${BUDGET_MODE_LABELS[mode]} uses.`,
			);
		return false;
	};

	/** How many linked occurrences, in any schedule, Link each transaction. */
	const linkCounts = new Map<string, number>();
	for (const { occurrences } of data.scheduledTransactions)
		for (const { status, linkedTransactionRef } of occurrences)
			if (status === "linked" && linkedTransactionRef !== null)
				linkCounts.set(
					linkedTransactionRef,
					(linkCounts.get(linkedTransactionRef) ?? 0) + 1,
				);

	for (const schedule of data.scheduledTransactions) {
		const owner = `Scheduled Transaction ${schedule.ref}`;
		if (!isValidDay(schedule.nextDate))
			fail(`${owner} has an invalid next date ${schedule.nextDate}.`);
		if (schedule.endDate !== null && !isValidDay(schedule.endDate))
			fail(`${owner} has an invalid end date ${schedule.endDate}.`);
		const rangeProblem = scheduleDateProblem(schedule);
		if (rangeProblem) fail(`${owner}: ${rangeProblem}.`);
		if (
			schedule.anchorDay !== null &&
			(schedule.anchorDay < 1 || schedule.anchorDay > 31)
		)
			fail(`${owner} has an invalid anchor day ${schedule.anchorDay}.`);
		const splitProblem = scheduleSplitProblem(
			{
				amount: schedule.amount,
				hasCategory: schedule.categoryRef !== null,
				hasTransfer: schedule.transferAccountRef !== null,
			},
			schedule.splits.map(({ amount }) => amount),
		);
		if (splitProblem) fail(`${owner}: ${splitProblem}.`);
		requireRef(accounts, schedule.accountRef, owner, "account");
		requireRef(accounts, schedule.transferAccountRef, owner, "account");
		if (schedule.transferAccountRef === schedule.accountRef)
			fail(`${owner} transfers to its own account.`);
		requireRef(payees, schedule.payeeRef, owner, "Payee");
		requireRef(categories, schedule.categoryRef, owner, "Category");
		for (const tagRef of schedule.tagRefs)
			requireRef(tags, tagRef, owner, "Tag");
		for (const { date, status, linkedTransactionRef } of schedule.occurrences) {
			if (!isValidDay(date))
				fail(`${owner} has an occurrence on an invalid date ${date}.`);
			if (status !== "linked" && linkedTransactionRef !== null)
				fail(
					`${owner}'s ${status} occurrence on ${date} has a linked transaction.`,
				);
			requireRef(
				transactions,
				linkedTransactionRef,
				`${owner}'s occurrence on ${date}`,
				"transaction",
			);
			const linked =
				linkedTransactionRef === null
					? undefined
					: transactions.get(linkedTransactionRef);
			if (!linked) continue;
			const linkProblem = occurrenceLinkProblem({
				postedFromSchedule: linked.scheduleRef !== null,
				heldByAnotherLink: (linkCounts.get(linked.ref) ?? 0) > 1,
			});
			if (linkProblem)
				fail(`${owner}'s occurrence on ${date}: ${linkProblem}.`);
		}
		if (
			new Set(schedule.occurrences.map(({ date }) => date)).size !==
			schedule.occurrences.length
		)
			fail(`${owner} records the same occurrence date twice.`);
		for (const line of schedule.splits) {
			const lineOwner = `Scheduled Transaction split line ${line.ref}`;
			requireRef(payees, line.payeeRef, lineOwner, "Payee");
			requireRef(categories, line.categoryRef, lineOwner, "Category");
			requireRef(accounts, line.transferAccountRef, lineOwner, "account");
			if (line.transferAccountRef === schedule.accountRef)
				fail(`${lineOwner} transfers to its schedule's own account.`);
			for (const tagRef of line.tagRefs)
				requireRef(tags, tagRef, lineOwner, "Tag");
		}
	}

	const holdings = refs(data.investmentHoldings, "Holdings");
	for (const holding of data.investmentHoldings) {
		const owner = `Investment Holding "${holding.name}"`;
		requireRef(accounts, holding.accountRef, owner, "account");
		const account = accounts.get(holding.accountRef);
		if (account && !isInvestmentAccountType(account.type))
			fail(`${owner} belongs to an account that isn't an Investment Account.`);
		const parsed = createHoldingInputSchema.safeParse(holding);
		if (!parsed.success)
			fail(`${owner} is invalid: ${parsed.error.issues[0]?.message}.`);
		failRefusals(owner, [
			manualPriceRefusal(holding.pricingSource, holding.manualPrice),
		]);
	}

	for (const {
		accountRef,
		holdingRef,
		...entry
	} of data.investmentTransactions) {
		const owner = `An Investment Transaction on ${entry.date}`;
		requireRef(accounts, accountRef, owner, "account");
		requireRef(holdings, holdingRef, owner, "Holding");
		const account = accounts.get(accountRef);
		if (account && !isInvestmentAccountType(account.type))
			fail(`${owner} belongs to an account that isn't an Investment Account.`);
		const holding = holdingRef === null ? undefined : holdings.get(holdingRef);
		if (holding && holding.accountRef !== accountRef)
			fail(`${owner} is on a Holding of another account.`);
		const refusal = investmentTransactionRecordRefusal({
			...entry,
			holdingId: holdingRef,
		});
		if (refusal) fail(`${owner} is invalid: ${refusal}.`);
	}

	const snapshotKeys = new Set<string>();
	for (const snapshot of data.balanceSnapshots) {
		const owner = "An Account Balance Snapshot";
		requireRef(accounts, snapshot.accountRef, owner, "account");
		if (!isValidDay(snapshot.date))
			fail(`${owner} has an invalid date ${snapshot.date}.`);
		const key = `${snapshot.accountRef}\u0000${snapshot.date}`;
		if (snapshotKeys.has(key))
			fail(
				`An account has two Account Balance Snapshots for ${snapshot.date}.`,
			);
		snapshotKeys.add(key);
	}

	const assigned = new Set<string>();
	if (modeAllows(data.assignments, "zero_based", "Assigned amounts"))
		for (const a of data.assignments) {
			requireRef(
				categories,
				a.categoryRef,
				`Assigned for ${a.month}`,
				"Category",
			);
			requireMonth(a.month, "Assigned");
			const key = `${a.categoryRef}\u0000${a.month}`;
			if (assigned.has(key))
				fail(`A Category has two Assigned values for ${a.month}.`);
			assigned.add(key);
		}

	/**
	 * Reports a target whose Category or group is missing, or whose group
	 * isn't an expense group; returns the target. `categoryKindRule` also
	 * restricts which Category Group kinds a Category target may be in.
	 */
	const checkedTarget = (
		target: NormalizedPlanTarget,
		owner: string,
		categoryKindRule?: CategoryKindRule,
	) =>
		resolvePlanTarget(target, {
			category: (ref) => {
				requireRef(categories, ref, owner, "Category");
				const cat = categories.get(ref);
				const kind = cat && groups.get(cat.groupRef)?.kind;
				if (
					cat &&
					kind &&
					categoryKindRule &&
					!categoryKindRule.isAllowedKind(kind)
				)
					fail(`${owner} ${categoryKindRule.describeRefusal(cat.name)}`);
				return ref;
			},
			group: (ref) => {
				const group = groups.get(ref);
				if (!group) requireRef(groups, ref, owner, "Category Group");
				else if (!isForecastExpenseGroup(group.kind))
					fail(
						`${owner} refers to Category Group "${group.name}", which isn't an expense group.`,
					);
				return ref;
			},
		});
	const checkedTargetKey = (
		target: NormalizedPlanTarget,
		owner: string,
		categoryKindRule?: CategoryKindRule,
	) => forecastPlanTargetKey(checkedTarget(target, owner, categoryKindRule));
	/** The Category kind rule the Rollover services apply to a Move or Reset. */
	const rolloverCategoryRule: CategoryKindRule = {
		isAllowedKind: isForecastExpenseGroup,
		describeRefusal: (name: string) =>
			`refers to Category "${name}", which isn't an expense Category.`,
	};
	/** The Category kind rule `ForecastPlanningService` applies to a Planned write. */
	const plannedCategoryRule: CategoryKindRule = {
		isAllowedKind: canHoldForecastPlanned,
		describeRefusal: (name: string) =>
			`refers to Category "${name}", which is a Credit Card Payment Category.`,
	};

	const planned = new Set<string>();
	if (modeAllows(data.plannedEntries, "forecast", "Planned amounts"))
		for (const entry of data.plannedEntries) {
			const owner = `Planned for ${entry.month}`;
			const key = `${checkedTargetKey(entry.target, owner, plannedCategoryRule)}\u0000${entry.entryKind}\u0000${entry.month}`;
			requireMonth(entry.month, "Planned");
			if (!setForecastPlannedInput.shape.amount.safeParse(entry.amount).success)
				fail(`${owner} is negative (${entry.amount}).`);
			if (planned.has(key))
				fail(
					`A Category, Category Group or the Flex Budget has Planned stored twice for ${entry.month}.`,
				);
			planned.add(key);
		}
	if (modeAllows(data.rolloverMoves, "forecast", "Move Rollovers"))
		for (const move of data.rolloverMoves) {
			const owner = `A Move Rollover in ${move.month}`;
			const from = checkedTarget(move.from, owner, rolloverCategoryRule);
			const to = checkedTarget(move.to, owner, rolloverCategoryRule);
			requireMonth(move.month, "A Move Rollover");
			if (!moveRolloverInput.shape.amount.safeParse(move.amount).success)
				fail(`${owner} moves an amount of 0.`);
			if (isSameForecastPlanTarget(from, to))
				fail(`${owner} moves Rollover from a target to itself.`);
		}
	const resets = new Set<string>();
	if (modeAllows(data.rolloverResets, "forecast", "Reset Rollovers"))
		for (const reset of data.rolloverResets) {
			const owner = `A Reset Rollover in ${reset.month}`;
			const key = `${checkedTargetKey(reset.target, owner, rolloverCategoryRule)}\u0000${reset.month}`;
			requireMonth(reset.month, "A Reset Rollover");
			if (resets.has(key))
				fail(
					`A Category, Category Group or the Flex Budget has two Reset Rollovers in ${reset.month}.`,
				);
			resets.add(key);
		}

	const targetCategories = new Set<string>();
	if (modeAllows(data.targets, "zero_based", "Targets"))
		for (const t of data.targets) {
			requireRef(categories, t.categoryRef, "A Target", "Category");
			const category = categories.get(t.categoryRef);
			const owner = `The ${TARGET_CADENCE_LABELS[t.cadence]} Target on ${category ? `Category "${category.name}"` : t.categoryRef}`;
			if (!isAcceptedTargetDefinition(t))
				fail(`${owner} isn't one OpenBudget accepts.`);
			if (t.rolloverBehavior === "cc_payoff_by_date") {
				const card = category?.linkedAccountRef
					? accounts.get(category.linkedAccountRef)
					: undefined;
				if (category && !(card && canFundCardPayoff(card)))
					fail(`${owner} needs a Credit Card Payment Category.`);
			}
			if (targetCategories.has(t.categoryRef))
				fail(
					`Category ${category ? `"${category.name}"` : t.categoryRef} has two Targets.`,
				);
			targetCategories.add(t.categoryRef);
		}
	const targetsByCategory = new Map(
		data.targets.map((t) => [t.categoryRef, t]),
	);
	const pairedCategories = new Set<string>();
	for (const {
		name,
		type,
		closed,
		loanTerms,
		pairedCategoryRef = null,
	} of data.accounts) {
		if (pairedCategoryRef === null) continue;
		const owner = `Account "${name}"'s Paired Category`;
		requireRef(categories, pairedCategoryRef, owner, "Category");
		if (pairedCategories.has(pairedCategoryRef))
			fail(
				`Two loans are paired with the same Category (${pairedCategoryRef}).`,
			);
		pairedCategories.add(pairedCategoryRef);
		const cat = categories.get(pairedCategoryRef);
		const group = cat && groups.get(cat.groupRef);
		failRefusals(owner, [
			loanPairingModeRefusal(mode),
			pairedAccountRefusal(type, closed),
			cat && group
				? pairedCategoryRefusal({
						groupKind: group.kind,
						linkedAccountId: cat.linkedAccountRef,
					})
				: null,
		]);
		// Only Zero-Based Mode has the Target the pairing needs.
		if (mode !== "zero_based" || !loanTerms) continue;
		const pairedTarget = targetsByCategory.get(pairedCategoryRef);
		if (!pairedTarget) fail(`${owner} has no Target.`);
		else
			failRefusals(owner, [
				pairedTargetRefusal({ name, ...loanTerms }, pairedTarget),
			]);
	}
	const snoozes = new Set<string>();
	if (modeAllows(data.targetSnoozes, "zero_based", "Target Snoozes"))
		for (const s of data.targetSnoozes) {
			const owner = `A Target Snooze for ${s.month}`;
			requireRef(categories, s.categoryRef, owner, "Category");
			requireMonth(s.month, owner);
			if (!targetCategories.has(s.categoryRef))
				fail(
					`${owner} refers to a Category without a Target (${s.categoryRef}).`,
				);
			const key = `${s.categoryRef}\u0000${s.month}`;
			if (snoozes.has(key))
				fail(`A Target is snoozed twice for ${s.month} (${s.categoryRef}).`);
			snoozes.add(key);
		}

	const tombstones = new Set<string>();
	for (const t of data.syncedTransactionTombstones) {
		requireRef(
			accounts,
			t.accountRef,
			"A synced-transaction tombstone",
			"account",
		);
		const key = `${t.accountRef}\u0000${t.provider}\u0000${t.externalTransactionId}`;
		if (!tombstones.has(key)) tombstones.add(key);
		else fail(`A synced-transaction tombstone appears twice.`);
	}

	/** The rows each kind of rule reference must name. */
	const ruleTargets = {
		payee: [payees, "Payee"],
		category: [categories, "Category"],
		tag: [tags, "Tag"],
		account: [accounts, "account"],
		// The IR has no Goals, so a rule can't link to one.
		goal: [new Map(), "Goal"],
	} as const;
	for (const rule of data.transactionRules) {
		const owner = `Transaction Rule "${rule.name}"`;
		const { conditions, actions } = rule;
		// The rules contract's stored schema: allows unresolved blank slots
		// only when disabled and flagged, plus an Auto-Split that adds up.
		const parsed = storedTransactionRuleSchema.safeParse(rule);
		if (!parsed.success)
			fail(
				`${owner} isn't one OpenBudget accepts (${parsed.error.issues[0]?.message}).`,
			);
		const [autoSplitError] = autoSplitRuleIssues(
			conditions,
			actions.classification,
		).errors;
		if (autoSplitError) fail(`${owner}: ${autoSplitError}`);
		for (const { kind, id } of listRuleReferences(rule).filter(
			isRowReference,
		)) {
			const [rows, label] = ruleTargets[kind];
			requireRef(rows, id, owner, label);
		}
	}

	for (const view of data.focusedViews) {
		const owner = `Focused View "${view.name}"`;
		const parsed = saveFocusedViewInput.safeParse({
			name: view.name,
			categoryIds: view.categoryRefs,
		});
		if (!parsed.success)
			fail(
				`${owner} isn't one OpenBudget accepts (${parsed.error.issues[0]?.message}).`,
			);
		for (const ref of view.categoryRefs)
			requireRef(categories, ref, owner, "Category");
	}

	for (const mapping of data.importMappings) {
		const problem = importMappingProblem(mapping);
		if (problem) fail(`Import mapping "${mapping.name}": ${problem}.`);
	}

	if (errors.length <= MAX_REPORTED_ERRORS) return errors;
	return [
		...errors.slice(0, MAX_REPORTED_ERRORS),
		`…and ${errors.length - MAX_REPORTED_ERRORS} more problems.`,
	];
}

/** Each account's balance after import: the sum of its rows' amounts. */
export function importedBalances(
	data: NormalizedBudgetImport,
): Map<string, { balance: number; transactionCount: number }> {
	const totals = new Map(
		data.accounts.map(({ ref }) => [ref, { balance: 0, transactionCount: 0 }]),
	);
	for (const { accountRef, amount } of data.transactions) {
		const total = totals.get(accountRef);
		if (!total) continue;
		total.balance += amount;
		total.transactionCount += 1;
	}
	return totals;
}

import { and, asc, eq } from "drizzle-orm";
import {
	budget,
	budgetMember,
	category,
	categoryGroup,
	financialAccount,
	goal,
	payee,
	tag,
	transactionRule,
} from "@/db/schema";
import { allocateAutoSplit } from "@/lib/auto-split";
import {
	autofillCategoryId,
	crossBoundaryTransferRequiresCategory,
	type EntryKind,
	foldPayeeName,
	type GoalKind,
	type Minor,
	type ReviewStatus,
	RULE_GUARD_STATUSES,
	RULE_GUARDS,
	type RuleFallbackSkipReason,
	type RuleGuard,
	type RuleTraceStatus,
} from "@/lib/contracts/common";
import {
	type GoalLink,
	type GoalLinkFields,
	goalLinkAmountRefusal,
	goalLinkGoalRefusal,
	goalLinkOf,
} from "@/lib/contracts/goals";
import type {
	RuleActions,
	RuleClassification,
	RuleCondition,
	TransactionRuleDefinition,
} from "@/lib/contracts/transaction-rules";
import { carriedGoalLink, goalLinkColumns } from "@/lib/services/goal-links";
import type { DbExecutor } from "@/lib/services/payee-service";
import type { SplitLine } from "@/lib/services/split-lines";

/**
 * A ledger row as Transaction Rules see it. The cascade reads and rewrites this
 * shape only, so the same evaluation serves imports, dry runs, and previews.
 * `goalId` and `goalLinkKind` are the row's own link; the lines of a split row
 * hold the links instead.
 */
export interface RuleSubject extends GoalLinkFields {
	accountId: string;
	/** Signed minor units; negative is an outflow. */
	amount: Minor;
	originalStatement: string | null;
	/** `id: null` is a Payee name not yet in the Budget; the caller creates it. */
	payee: { id: string | null; name: string } | null;
	categoryId: string | null;
	isSplit: boolean;
	transferAccountId: string | null;
	memo: string | null;
	tagIds: string[];
	isHidden: boolean;
	reviewStatus: ReviewStatus;
	reviewerId: string | null;
	/** Member Attribution: a member's user ID, or null for Shared. */
	attributedUserId?: string | null;
	entryKind: EntryKind;
	/**
	 * Set only when an Auto-Split rule split the row during this evaluation;
	 * the caller writes these as the row's split lines.
	 */
	splitLines?: RuleSplitLine[];
}

/** One line an Auto-Split rule gives a row, with the row's Goal link. */
export interface RuleSplitLine extends GoalLinkFields {
	categoryId: string;
	payee: { id: string; name: string } | null;
	memo: string | null;
	tagIds: string[];
	/** Per-split Member Attribution override (`null` = Shared), omitted when inherited. */
	attributedUserId?: string | null;
	/** Signed like the row. */
	amount: Minor;
	/** Rounding leftover added to this line (the preview's `+1¢`), else 0. */
	residual: Minor;
}

/** The split line that writing `line` leaves on the row. */
export function ruleSplitLineToWrite(line: RuleSplitLine): SplitLine {
	return {
		categoryId: line.categoryId,
		payeeId: line.payee?.id ?? null,
		amount: line.amount,
		memo: line.memo,
		attributedUserId: line.attributedUserId,
		goalLink: goalLinkOf(line),
		tagIds: line.tagIds,
	};
}

interface CatalogPayee {
	id: string;
	name: string;
	/** The category the Payee fallback applies; null when Off or unlearned. */
	autoCategoryId: string | null;
}

/**
 * The Budget's IDs and Payees the cascade resolves against. Rule JSON holds
 * IDs without foreign keys, so actions naming a deleted record are skipped.
 */
export interface RuleEngineCatalog {
	payeesById: Map<string, CatalogPayee>;
	payeeIdsByFoldedName: Map<string, string>;
	categoryIds: ReadonlySet<string>;
	tagIds: ReadonlySet<string>;
	/** Owner and Editor members who can be a Reviewer. */
	reviewerIds: ReadonlySet<string>;
	/** Every member, who can hold Member Attribution whatever their role. */
	memberIds: ReadonlySet<string>;
	/**
	 * Open accounts, for Convert to Transfer targets and transfer Category
	 * rules. A transfer whose other account is missing has no Category.
	 */
	accountsById: ReadonlyMap<string, RuleCatalogAccount>;
	/** Goals that take new links: archived ones are left out (Forecast Mode). */
	goalsById: ReadonlyMap<string, RuleCatalogGoal>;
	/**
	 * Whether the Budget Account side of a transfer with a Tracking Account
	 * needs a Category (Zero-Based Mode), as it does when saved by hand.
	 */
	transferCategoryRequired: boolean;
}

export interface RuleCatalogAccount {
	id: string;
	/** true is a Budget Account, false a Tracking Account. */
	onBudget: boolean;
}

export interface RuleCatalogGoal {
	id: string;
	kind: GoalKind;
}

export function createRuleEngineCatalog(input: {
	payees: CatalogPayee[];
	categoryIds: Iterable<string>;
	tagIds: Iterable<string>;
	reviewerIds: Iterable<string>;
	memberIds?: Iterable<string>;
	accounts?: Iterable<RuleCatalogAccount>;
	goals?: Iterable<RuleCatalogGoal>;
	transferCategoryRequired?: boolean;
}): RuleEngineCatalog {
	const catalog: RuleEngineCatalog = {
		payeesById: new Map(),
		payeeIdsByFoldedName: new Map(),
		categoryIds: new Set(input.categoryIds),
		tagIds: new Set(input.tagIds),
		reviewerIds: new Set(input.reviewerIds),
		memberIds: new Set(input.memberIds ?? input.reviewerIds),
		accountsById: new Map(
			[...(input.accounts ?? [])].map((account) => [account.id, account]),
		),
		goalsById: new Map([...(input.goals ?? [])].map((row) => [row.id, row])),
		transferCategoryRequired: input.transferCategoryRequired ?? false,
	};
	for (const entry of input.payees) addCatalogPayee(catalog, entry);
	return catalog;
}

/** Registers a Payee created mid-batch so later rows resolve it by name. */
export function addCatalogPayee(
	catalog: RuleEngineCatalog,
	entry: CatalogPayee,
): void {
	catalog.payeesById.set(entry.id, entry);
	const key = foldPayeeName(entry.name);
	if (!catalog.payeeIdsByFoldedName.has(key)) {
		catalog.payeeIdsByFoldedName.set(key, entry.id);
	}
}

/** Resolves a Payee name to the Budget's Payee, or a not-yet-created one. */
export function resolveRulePayeeName(
	catalog: RuleEngineCatalog,
	name: string,
): { id: string | null; name: string } {
	const trimmed = name.trim();
	const id = catalog.payeeIdsByFoldedName.get(foldPayeeName(trimmed));
	const found = id ? catalog.payeesById.get(id) : undefined;
	return found
		? { id: found.id, name: found.name }
		: { id: null, name: trimmed };
}

export type RuleFieldChange =
	| { field: "payee"; before: string | null; after: string | null }
	| { field: "category"; before: string | null; after: string | null }
	/** Account ids of the transfer's other side. */
	| { field: "transfer"; before: string | null; after: string | null }
	| { field: "tags"; before: string[]; after: string[] }
	| { field: "split"; before: null; after: RuleSplitLine[] }
	| { field: "memo"; before: string | null; after: string | null }
	| { field: "hidden"; before: boolean; after: boolean }
	| { field: "goal"; before: GoalLink | null; after: GoalLink }
	| {
			field: "attribution";
			before: string | null;
			after: string | null;
	  }
	| {
			field: "review";
			before: { status: ReviewStatus; reviewerId: string | null };
			after: { status: ReviewStatus; reviewerId: string | null };
	  };

export interface RuleTraceStep {
	ruleId: string;
	ruleName: string;
	status: RuleTraceStatus;
	/** Set on `halted` steps: the matched rule whose stop gate ended the cascade. */
	haltedByRuleId: string | null;
	haltedByRuleName: string | null;
	/** Set on `condition_not_met` steps: index into the rule's conditions. */
	failedConditionIndex: number | null;
	/** Matched steps only. A `stopped_chain` step may still carry guards. */
	guards: RuleGuard[];
	changes: RuleFieldChange[];
}

export type PayeeFallbackTrace =
	| { status: "applied"; payeeId: string; categoryId: string }
	| { status: "skipped"; reason: RuleFallbackSkipReason };

export interface RuleEvaluation {
	before: RuleSubject;
	after: RuleSubject;
	/** One step per rule, in priority order. */
	steps: RuleTraceStep[];
	/** The terminal step after the rules. */
	fallback: PayeeFallbackTrace;
	matchedRuleIds: string[];
	/** Whether anything about the row changed, including the fallback. */
	changed: boolean;
}

const PROTECTED_ENTRY_KINDS: ReadonlySet<EntryKind> = new Set([
	"opening",
	"adjustment",
]);

/**
 * Runs the Transaction Rule cascade on one row without persisting anything:
 * rules run top-to-bottom by priority, each seeing earlier rules' changes;
 * a matched stop gate halts the rest; then the Payee fallback categorizes the
 * row unless a matched rule classified it.
 *
 * A Convert to Transfer that would leave a Budget↔Tracking transfer without
 * the Category the Budget requires is skipped, and the cascade runs again
 * without it, so later rules see the row as it really ends up.
 */
export function evaluateTransactionRules(
	subject: RuleSubject,
	rules: readonly TransactionRuleDefinition[],
	catalog: RuleEngineCatalog,
): RuleEvaluation {
	const skippedConversions = new Set<string>();
	for (;;) {
		const evaluation = runCascade(subject, rules, catalog, skippedConversions);
		const uncategorized = uncategorizedTransferRuleId(evaluation, catalog);
		if (uncategorized === null) return evaluation;
		skippedConversions.add(uncategorized);
	}
}

/**
 * The rule whose Convert to Transfer left a Budget↔Tracking transfer without
 * a required Category on its Budget Account side. A rule cannot give the
 * other row a Category, so converting a Tracking Account row never qualifies.
 */
function uncategorizedTransferRuleId(
	{ after, steps }: RuleEvaluation,
	catalog: RuleEngineCatalog,
): string | null {
	if (!catalog.transferCategoryRequired) return null;
	const converted = steps.find((entry) =>
		entry.changes.some((change) => change.field === "transfer"),
	);
	if (!converted || after.transferAccountId === null) return null;
	const own = catalog.accountsById.get(after.accountId);
	const other = catalog.accountsById.get(after.transferAccountId);
	if (!own || !other || own.onBudget === other.onBudget) return null;
	return own.onBudget && after.categoryId !== null ? null : converted.ruleId;
}

function runCascade(
	subject: RuleSubject,
	rules: readonly TransactionRuleDefinition[],
	catalog: RuleEngineCatalog,
	skippedConversions: ReadonlySet<string>,
): RuleEvaluation {
	const ordered = [...rules].sort((a, b) => a.priority - b.priority);
	const before = cloneSubject(subject);

	if (PROTECTED_ENTRY_KINDS.has(subject.entryKind)) {
		return {
			before,
			after: cloneSubject(subject),
			steps: ordered.map((rule) => step(rule, "protected_system")),
			fallback: { status: "skipped", reason: "protected_system" },
			matchedRuleIds: [],
			changed: false,
		};
	}

	const current = cloneSubject(subject);
	const steps: RuleTraceStep[] = [];
	const matchedRuleIds: string[] = [];
	let haltedBy: TransactionRuleDefinition | null = null;
	let ruleClassified = false;

	for (const rule of ordered) {
		if (haltedBy) {
			steps.push({
				...step(rule, "halted"),
				haltedByRuleId: haltedBy.id,
				haltedByRuleName: haltedBy.name,
			});
			continue;
		}
		if (!rule.enabled) {
			steps.push(step(rule, "disabled"));
			continue;
		}
		const failedConditionIndex = firstFailingCondition(rule, current, catalog);
		if (failedConditionIndex !== null) {
			steps.push({ ...step(rule, "condition_not_met"), failedConditionIndex });
			continue;
		}

		const applied = applyRuleActions(
			current,
			rule.actions,
			catalog,
			skippedConversions.has(rule.id),
		);
		ruleClassified ||= applied.classified;
		matchedRuleIds.push(rule.id);
		const guard = RULE_GUARDS.find((name) => applied.guards.includes(name));
		const status: RuleTraceStatus = rule.stopProcessing
			? "stopped_chain"
			: guard
				? RULE_GUARD_STATUSES[guard]
				: "matched";
		steps.push({
			...step(rule, status),
			guards: applied.guards,
			changes: applied.changes,
		});
		if (rule.stopProcessing) haltedBy = rule;
	}

	const fallback = applyPayeeFallback(current, ruleClassified, catalog);
	moveGoalLinkToSplitLines(current);
	return {
		before,
		after: current,
		steps,
		fallback,
		matchedRuleIds,
		changed:
			fallback.status === "applied" ||
			steps.some((entry) => entry.changes.length > 0),
	};
}

function step(
	rule: TransactionRuleDefinition,
	status: RuleTraceStatus,
): RuleTraceStep {
	return {
		ruleId: rule.id,
		ruleName: rule.name,
		status,
		haltedByRuleId: null,
		haltedByRuleName: null,
		failedConditionIndex: null,
		guards: [],
		changes: [],
	};
}

function cloneSubject(subject: RuleSubject): RuleSubject {
	return {
		...subject,
		payee: subject.payee ? { ...subject.payee } : null,
		tagIds: [...subject.tagIds],
		...(subject.splitLines && {
			splitLines: subject.splitLines.map(cloneSplitLine),
		}),
	};
}

function cloneSplitLine(line: RuleSplitLine): RuleSplitLine {
	return {
		...line,
		payee: line.payee ? { ...line.payee } : null,
		tagIds: [...line.tagIds],
	};
}

/** A rule with no enabled conditions never matches. */
function firstFailingCondition(
	rule: TransactionRuleDefinition,
	row: RuleSubject,
	catalog: RuleEngineCatalog,
): number | null {
	let checked = 0;
	for (const [index, condition] of rule.conditions.entries()) {
		if (!condition.enabled) continue;
		checked++;
		if (!matchesCondition(condition, row, catalog)) return index;
	}
	return checked === 0 ? 0 : null;
}

/** Case-insensitive text for comparisons, with a missing value as empty. */
function fold(value: string | null | undefined): string {
	return foldPayeeName(value ?? "");
}

export function matchesCondition(
	condition: RuleCondition,
	row: RuleSubject,
	_catalog: RuleEngineCatalog,
): boolean {
	switch (condition.field) {
		case "originalStatement": {
			const haystack = fold(row.originalStatement);
			const needle = fold(condition.value);
			switch (condition.operator) {
				case "contains":
					return haystack.includes(needle);
				case "not_contains":
					return !haystack.includes(needle);
				case "equals":
					return haystack === needle;
				case "not_equals":
					return haystack !== needle;
				case "starts_with":
					return haystack.startsWith(needle);
			}
			break;
		}
		case "payee": {
			if ("payeeIds" in condition) {
				if (condition.payeeIds.length === 0) return false;
				const isListed =
					row.payee?.id != null && condition.payeeIds.includes(row.payee.id);
				return condition.operator === "is" ? isListed : !isListed;
			}
			const contains = fold(row.payee?.name).includes(fold(condition.value));
			return condition.operator === "contains" ? contains : !contains;
		}
		case "amount": {
			if (condition.direction === "outflow" && row.amount >= 0) return false;
			if (condition.direction === "inflow" && row.amount <= 0) return false;
			const magnitude = Math.abs(row.amount);
			switch (condition.operator) {
				case "=":
					return magnitude === condition.amount;
				case ">":
					return magnitude > condition.amount;
				case ">=":
					return magnitude >= condition.amount;
				case "<":
					return magnitude < condition.amount;
				case "<=":
					return magnitude <= condition.amount;
				case "between":
					return magnitude >= condition.min && magnitude <= condition.max;
			}
			break;
		}
		case "account": {
			if (condition.accountIds.length === 0) return false;
			const isListed = condition.accountIds.includes(row.accountId);
			return condition.operator === "is" ? isListed : !isListed;
		}
		case "category": {
			if (condition.operator === "is_uncategorized") {
				return (
					row.categoryId === null && !row.isSplit && !row.transferAccountId
				);
			}
			if (condition.categoryIds.length === 0) return false;
			const isListed =
				row.categoryId !== null &&
				condition.categoryIds.includes(row.categoryId);
			return condition.operator === "is" ? isListed : !isListed;
		}
		case "memo": {
			if (condition.operator === "is_empty") return fold(row.memo) === "";
			const contains = fold(row.memo).includes(fold(condition.value));
			return condition.operator === "contains" ? contains : !contains;
		}
		case "tags": {
			if (condition.tagIds.length === 0) return false;
			const has = (tagId: string) => row.tagIds.includes(tagId);
			switch (condition.operator) {
				case "has_any":
					return condition.tagIds.some(has);
				case "has_all":
					return condition.tagIds.every(has);
				case "has_none":
					return !condition.tagIds.some(has);
			}
			break;
		}
		case "memberAttribution": {
			if (condition.userIds.length === 0) return false;
			const isListed =
				row.attributedUserId != null &&
				condition.userIds.includes(row.attributedUserId);
			return condition.operator === "is" ? isListed : !isListed;
		}
	}
	return false;
}

const MEMO_APPEND_SEPARATOR = " · ";

function applyRuleActions(
	row: RuleSubject,
	actions: RuleActions,
	catalog: RuleEngineCatalog,
	skipConversion: boolean,
): { changes: RuleFieldChange[]; guards: RuleGuard[]; classified: boolean } {
	const changes: RuleFieldChange[] = [];
	const guards: RuleGuard[] = [];
	let classified = false;

	const nextPayee =
		actions.setPayeeId !== undefined
			? catalog.payeesById.get(actions.setPayeeId)
			: actions.setPayeeName !== undefined
				? resolveRulePayeeName(catalog, actions.setPayeeName)
				: undefined;
	if (nextPayee && !samePayee(row.payee, nextPayee)) {
		changes.push({
			field: "payee",
			before: row.payee?.name ?? null,
			after: nextPayee.name,
		});
		row.payee = { id: nextPayee.id, name: nextPayee.name };
	}

	const classification = actions.classification;
	if (classification.type === "setCategory") {
		if (row.isSplit) {
			guards.push("already_split");
		} else if (
			row.transferAccountId !== null &&
			!transferLegCarriesCategory(row, row.transferAccountId, catalog)
		) {
			guards.push("transfer_category");
		} else if (catalog.categoryIds.has(classification.categoryId)) {
			classified = true;
			if (row.categoryId !== classification.categoryId) {
				changes.push({
					field: "category",
					before: row.categoryId,
					after: classification.categoryId,
				});
				row.categoryId = classification.categoryId;
			}
		}
	}
	if (classification.type === "autoSplit") {
		if (row.isSplit) {
			guards.push("already_split");
		} else {
			const lines = autoSplitLines(row, classification, catalog);
			if (lines) {
				classified = true;
				changes.push({
					field: "split",
					before: null,
					after: lines.map(cloneSplitLine),
				});
				row.isSplit = true;
				row.categoryId = null;
				row.splitLines = lines;
			}
		}
	}
	if (classification.type === "convertToTransfer" && skipConversion) {
		guards.push("transfer_category");
	} else if (classification.type === "convertToTransfer") {
		const converted = convertToTransfer(
			row,
			classification.targetAccountId,
			catalog,
		);
		if (converted === "already_split") guards.push("already_split");
		else if (converted) {
			classified = true;
			changes.push(...converted);
		}
	}

	const tags = [...row.tagIds];
	for (const tagId of actions.addTagIds) {
		if (catalog.tagIds.has(tagId) && !tags.includes(tagId)) tags.push(tagId);
	}
	const remaining = tags.filter(
		(tagId) => !actions.removeTagIds.includes(tagId),
	);
	if (!sameList(remaining, row.tagIds)) {
		changes.push({ field: "tags", before: row.tagIds, after: remaining });
		row.tagIds = remaining;
	}

	if (actions.setMemo) {
		const memo = nextMemo(row.memo, actions.setMemo);
		if (memo !== row.memo) {
			changes.push({ field: "memo", before: row.memo, after: memo });
			row.memo = memo;
		}
	}

	const link = ruleGoalLink(actions);
	if (link) {
		const guard = goalLinkGuard(row, link, catalog);
		const before = goalLinkOf(row);
		if (guard) {
			if (!guards.includes(guard)) guards.push(guard);
		} else if (
			before?.goalId !== link.goalId ||
			before.goalLinkKind !== link.goalLinkKind
		) {
			changes.push({ field: "goal", before, after: link });
			Object.assign(row, link);
		}
	}

	if (actions.setHidden !== undefined && actions.setHidden !== row.isHidden) {
		changes.push({
			field: "hidden",
			before: row.isHidden,
			after: actions.setHidden,
		});
		row.isHidden = actions.setHidden;
	}

	if (actions.setMemberAttribution) {
		const target = actions.setMemberAttribution.userId;
		// A member who left the Budget is skipped, like any missing reference.
		const valid = target === null || catalog.memberIds.has(target);
		if (valid && (row.attributedUserId ?? null) !== target) {
			changes.push({
				field: "attribution",
				before: row.attributedUserId ?? null,
				after: target,
			});
			row.attributedUserId = target;
		}
	}

	if (actions.setReviewStatus) {
		const target = actions.setReviewStatus;
		const reviewerId =
			target.status === "needs_review" &&
			target.reviewerId !== null &&
			catalog.reviewerIds.has(target.reviewerId)
				? target.reviewerId
				: null;
		if (row.reviewStatus !== target.status || row.reviewerId !== reviewerId) {
			changes.push({
				field: "review",
				before: { status: row.reviewStatus, reviewerId: row.reviewerId },
				after: { status: target.status, reviewerId },
			});
			row.reviewStatus = target.status;
			row.reviewerId = reviewerId;
		}
	}

	return { changes, guards, classified };
}

/** The Goal link a rule's Link to Goal action gives rows, or null. */
export function ruleGoalLink(actions: RuleActions): GoalLink | null {
	return goalLinkOf({
		goalId: actions.linkGoalId,
		goalLinkKind: actions.goalLinkKind,
	});
}

/**
 * Why the row can't take a rule's Goal link, or null when it can. A row that
 * was split before the cascade keeps its lines as they are, links included.
 */
function goalLinkGuard(
	row: RuleSubject,
	link: GoalLink,
	catalog: RuleEngineCatalog,
): RuleGuard | null {
	if (row.isSplit && !row.splitLines) return "already_split";
	const target = catalog.goalsById.get(link.goalId);
	return target &&
		goalLinkGoalRefusal(link.goalLinkKind, target.kind) === null &&
		goalLinkAmountRefusal(link.goalLinkKind, row.amount) === null
		? null
		: "goal_link";
}

/**
 * A split transaction can't hold a Goal link itself, so once the cascade
 * settles, a row it split hands its link to the lines that can take it.
 */
function moveGoalLinkToSplitLines(row: RuleSubject): void {
	const link = goalLinkOf(row);
	if (!link || !row.splitLines) return;
	row.splitLines = row.splitLines.map((line) => ({
		...line,
		...goalLinkColumns(carriedGoalLink(link, line.amount)),
	}));
	Object.assign(row, goalLinkColumns(null));
}

/**
 * The lines an Auto-Split gives `row`, or null when it can't split it: a
 * transfer, a line Category missing from the Budget, or an amount the lines
 * don't fit. Missing line Payees and Tags are dropped.
 */
function autoSplitLines(
	row: RuleSubject,
	classification: Extract<RuleClassification, { type: "autoSplit" }>,
	catalog: RuleEngineCatalog,
): RuleSplitLine[] | null {
	if (row.transferAccountId) return null;
	const { lines } = classification;
	if (lines.some((line) => !catalog.categoryIds.has(line.categoryId))) {
		return null;
	}
	const allocation = allocateAutoSplit(row.amount, classification.mode, lines);
	if (!allocation) return null;
	return lines.map((line, index) => {
		const linePayee = line.payeeId
			? catalog.payeesById.get(line.payeeId)
			: undefined;
		const lineAttribution =
			line.attributedUserId === null ||
			(typeof line.attributedUserId === "string" &&
				catalog.memberIds.has(line.attributedUserId))
				? line.attributedUserId
				: undefined;
		return {
			categoryId: line.categoryId,
			payee: linePayee ? { id: linePayee.id, name: linePayee.name } : null,
			memo: line.memo,
			tagIds: line.tagIds.filter((tagId) => catalog.tagIds.has(tagId)),
			...(lineAttribution !== undefined && {
				attributedUserId: lineAttribution,
			}),
			amount: allocation.amounts[index],
			residual: index === allocation.residualIndex ? allocation.residual : 0,
		};
	});
}

/**
 * Whether this leg of a transfer holds the Category: only the Budget Account
 * side of a transfer between a Budget Account and a Tracking Account does.
 */
function transferLegCarriesCategory(
	row: RuleSubject,
	otherAccountId: string,
	catalog: RuleEngineCatalog,
): boolean {
	const own = catalog.accountsById.get(row.accountId);
	const other = catalog.accountsById.get(otherAccountId);
	return Boolean(own && other && own.onBudget && !other.onBudget);
}

/**
 * Makes the row a transfer to `targetAccountId`. A row that is already a
 * transfer stays as it is (classified, so the Payee fallback leaves it), and
 * a missing or closed target, or the row's own account, is skipped.
 */
function convertToTransfer(
	row: RuleSubject,
	targetAccountId: string,
	catalog: RuleEngineCatalog,
): RuleFieldChange[] | "already_split" | null {
	if (row.isSplit) return "already_split";
	if (row.transferAccountId !== null) return [];
	if (
		targetAccountId === row.accountId ||
		!catalog.accountsById.has(targetAccountId)
	) {
		return null;
	}
	const changes: RuleFieldChange[] = [
		{ field: "transfer", before: null, after: targetAccountId },
	];
	row.transferAccountId = targetAccountId;
	if (
		row.categoryId !== null &&
		!transferLegCarriesCategory(row, targetAccountId, catalog)
	) {
		changes.push({ field: "category", before: row.categoryId, after: null });
		row.categoryId = null;
	}
	return changes;
}

function samePayee(
	current: RuleSubject["payee"],
	next: { id: string | null; name: string },
): boolean {
	if (!current) return false;
	if (current.id !== null || next.id !== null) return current.id === next.id;
	return foldPayeeName(current.name) === foldPayeeName(next.name);
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
	return a.length === b.length && a.every((value, index) => value === b[index]);
}

function nextMemo(
	memo: string | null,
	action: NonNullable<RuleActions["setMemo"]>,
): string | null {
	const isEmpty = (memo ?? "").trim() === "";
	switch (action.mode) {
		case "replace":
			return action.text;
		case "set_if_empty":
			return isEmpty ? action.text : memo;
		case "append":
			if (isEmpty) return action.text;
			// Re-running a rule must not append the same text twice.
			if (fold(memo).includes(fold(action.text))) return memo;
			return `${memo}${MEMO_APPEND_SEPARATOR}${action.text}`;
	}
}

function applyPayeeFallback(
	row: RuleSubject,
	ruleClassified: boolean,
	catalog: RuleEngineCatalog,
): PayeeFallbackTrace {
	if (ruleClassified) return { status: "skipped", reason: "rule_classified" };
	if (row.categoryId !== null || row.isSplit || row.transferAccountId) {
		return { status: "skipped", reason: "already_classified" };
	}
	const entry = row.payee?.id ? catalog.payeesById.get(row.payee.id) : null;
	if (!entry) return { status: "skipped", reason: "no_payee" };
	if (!entry.autoCategoryId || !catalog.categoryIds.has(entry.autoCategoryId)) {
		return { status: "skipped", reason: "no_auto_category" };
	}
	row.categoryId = entry.autoCategoryId;
	return {
		status: "applied",
		payeeId: entry.id,
		categoryId: entry.autoCategoryId,
	};
}

/** A Budget's rules and catalog, loaded once and evaluated per row. */
export interface BudgetRuleSet {
	rules: TransactionRuleDefinition[];
	catalog: RuleEngineCatalog;
	evaluate(subject: RuleSubject): RuleEvaluation;
}

/** Loads what the cascade needs for one Budget, for imports and dry runs. */
export function loadBudgetRuleSet(
	db: DbExecutor,
	budgetId: string,
): BudgetRuleSet {
	const rules = db
		.select({
			id: transactionRule.id,
			name: transactionRule.name,
			priority: transactionRule.priority,
			enabled: transactionRule.enabled,
			stopProcessing: transactionRule.stopProcessing,
			conditions: transactionRule.conditions,
			actions: transactionRule.actions,
		})
		.from(transactionRule)
		.where(eq(transactionRule.budgetId, budgetId))
		.orderBy(asc(transactionRule.priority), asc(transactionRule.id))
		.all();
	const mode = db
		.select({ mode: budget.mode })
		.from(budget)
		.where(eq(budget.id, budgetId))
		.get()?.mode;
	const members = db
		.select({ userId: budgetMember.userId, role: budgetMember.role })
		.from(budgetMember)
		.where(eq(budgetMember.budgetId, budgetId))
		.all();
	const catalog = createRuleEngineCatalog({
		transferCategoryRequired:
			mode !== undefined && crossBoundaryTransferRequiresCategory(mode),
		payees: db
			.select()
			.from(payee)
			.where(eq(payee.budgetId, budgetId))
			.all()
			.map((row) => ({
				id: row.id,
				name: row.name,
				autoCategoryId: autofillCategoryId(row),
			})),
		categoryIds: db
			.select({ id: category.id })
			.from(category)
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.where(eq(categoryGroup.budgetId, budgetId))
			.all()
			.map((row) => row.id),
		tagIds: db
			.select({ id: tag.id })
			.from(tag)
			.where(eq(tag.budgetId, budgetId))
			.all()
			.map((row) => row.id),
		reviewerIds: members
			.filter((row) => row.role !== "viewer")
			.map((row) => row.userId),
		memberIds: members.map((row) => row.userId),
		accounts: db
			.select({ id: financialAccount.id, onBudget: financialAccount.onBudget })
			.from(financialAccount)
			.where(
				and(
					eq(financialAccount.budgetId, budgetId),
					eq(financialAccount.closed, false),
				),
			)
			.all(),
		goals: db
			.select({ id: goal.id, kind: goal.kind })
			.from(goal)
			.where(and(eq(goal.budgetId, budgetId), eq(goal.isArchived, false)))
			.all(),
	});
	return {
		rules,
		catalog,
		evaluate: (subject) => evaluateTransactionRules(subject, rules, catalog),
	};
}

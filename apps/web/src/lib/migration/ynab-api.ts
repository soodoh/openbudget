import { z } from "zod";
import {
	foldPayeeName,
	isValidDay,
	isValidMonth,
	type Month,
	type ScheduledTransferCategoryRule,
	scheduledTransferCategoryRule,
} from "@/lib/contracts/common";
import {
	BUDGETING_SCOPE_NOT_CONFIGURED,
	FLEX_BUCKET_NOT_CONFIGURED,
	ROLLOVER_NOT_CONFIGURED,
} from "@/lib/contracts/forecast";
import {
	isValidYnabPlanId,
	type MigrationWarning,
	type YnabImportOptions,
	type YnabPlanSummary,
} from "@/lib/contracts/migration";
import { canSnoozeCategoryTarget } from "@/lib/contracts/planning";
import { deriveScheduleAnchorDay } from "@/lib/planning/occurrences";
import type {
	NormalizedAccount,
	NormalizedAssignment,
	NormalizedBudgetImport,
	NormalizedCategory,
	NormalizedCategoryGroup,
	NormalizedPayee,
	NormalizedScheduledSplit,
	NormalizedScheduledTransaction,
	NormalizedSplit,
	NormalizedTarget,
	NormalizedTargetSnooze,
	NormalizedTransaction,
} from "./normalized-import";
import {
	type MigrationAccountPreviewMetadata,
	MigrationImportError,
	type MigrationImportErrorStatus,
	type MigrationParseResult,
} from "./source-adapter";
import {
	createYnabFlagTagRegistry,
	formatYnabLoanNotes,
	isYnabInternalMasterGroup,
	isYnabReadyToAssignCategory,
	isYnabTransferPayeeName,
	mapYnabAccountType,
	mapYnabApprovedStatus,
	mapYnabCategoryGoalToTarget,
	mapYnabClearedState,
	mapYnabScheduleFrequency,
	milliunitsToMinor,
	normalizeYnabText,
	parseYnabSnoozeMonth,
	reconcileSplitMinorAmounts,
} from "./ynab-shared";

/** Hard-pinned YNAB v1 API base URL. Never configurable by callers. */
export const YNAB_API_BASE_URL = "https://api.ynab.com/v1";
/** The adapter stages a Zero-Based Mode Budget; `applyYnabTargetMode` converts it. */
const IMPORT_BUDGET_MODE = "zero_based";
const YNAB_API_ORIGIN = "https://api.ynab.com";
const DEFAULT_YNAB_TIMEOUT_MS = 30_000;

export class YnabApiError extends MigrationImportError {
	constructor(status: MigrationImportErrorStatus, message: string) {
		super(message, status);
		this.name = "YnabApiError";
	}
}

export interface YnabRequestOptions {
	timeoutMs?: number;
}

const ynabCurrencyFormatSchema = z
	.object({
		iso_code: z.string().nullable().optional(),
	})
	.nullable()
	.optional();

const ynabPlanSummaryItemSchema = z.object({
	id: z.string().min(1),
	name: z.string(),
	last_modified_on: z.string().nullable().optional(),
	currency_format: ynabCurrencyFormatSchema,
});

const ynabPlansResponseSchema = z.object({
	data: z.object({
		plans: z.array(ynabPlanSummaryItemSchema).optional(),
		budgets: z.array(ynabPlanSummaryItemSchema).optional(),
	}),
});

const periodicNumberMapSchema = z
	.record(z.string(), z.number())
	.nullable()
	.optional();

const ynabAccountSchema = z.object({
	id: z.string().min(1),
	name: z.string(),
	type: z.string(),
	on_budget: z.boolean().optional(),
	closed: z.boolean().optional(),
	note: z.string().nullable().optional(),
	balance: z.number(),
	debt_interest_rates: periodicNumberMapSchema,
	debt_minimum_payments: periodicNumberMapSchema,
	deleted: z.boolean().optional(),
});

const ynabCategorySchema = z.object({
	id: z.string().min(1),
	category_group_id: z.string().optional(),
	original_category_group_id: z.string().nullable().optional(),
	name: z.string(),
	hidden: z.boolean().optional(),
	note: z.string().nullable().optional(),
	deleted: z.boolean().optional(),
	goal_type: z.string().nullable().optional(),
	goal_needs_whole_amount: z.boolean().nullable().optional(),
	goal_day: z.number().nullable().optional(),
	goal_cadence: z.number().nullable().optional(),
	goal_cadence_frequency: z.number().nullable().optional(),
	goal_creation_month: z.string().nullable().optional(),
	goal_target: z.number().nullable().optional(),
	goal_target_month: z.string().nullable().optional(),
	goal_snoozed_at: z.string().nullable().optional(),
});

const ynabCategoryGroupSchema = z.object({
	id: z.string().min(1),
	name: z.string(),
	hidden: z.boolean().optional(),
	deleted: z.boolean().optional(),
	categories: z.array(ynabCategorySchema).optional(),
});

const ynabPayeeSchema = z.object({
	id: z.string().min(1),
	name: z.string(),
	transfer_account_id: z.string().nullable().optional(),
	deleted: z.boolean().optional(),
});

const ynabSubtransactionSchema = z.object({
	id: z.string().min(1),
	transaction_id: z.string().optional(),
	amount: z.number(),
	memo: z.string().nullable().optional(),
	payee_id: z.string().nullable().optional(),
	payee_name: z.string().nullable().optional(),
	category_id: z.string().nullable().optional(),
	category_name: z.string().nullable().optional(),
	transfer_account_id: z.string().nullable().optional(),
	transfer_transaction_id: z.string().nullable().optional(),
	flag_color: z.string().nullable().optional(),
	flag_name: z.string().nullable().optional(),
	deleted: z.boolean().optional(),
});

const ynabTransactionSchema = z.object({
	id: z.string().min(1),
	date: z.string(),
	amount: z.number(),
	memo: z.string().nullable().optional(),
	cleared: z.string().nullable().optional(),
	approved: z.boolean().nullable().optional(),
	flag_color: z.string().nullable().optional(),
	flag_name: z.string().nullable().optional(),
	account_id: z.string().min(1),
	payee_id: z.string().nullable().optional(),
	payee_name: z.string().nullable().optional(),
	category_id: z.string().nullable().optional(),
	category_name: z.string().nullable().optional(),
	transfer_account_id: z.string().nullable().optional(),
	transfer_transaction_id: z.string().nullable().optional(),
	import_id: z.string().nullable().optional(),
	import_payee_name: z.string().nullable().optional(),
	import_payee_name_original: z.string().nullable().optional(),
	deleted: z.boolean().optional(),
	subtransactions: z.array(ynabSubtransactionSchema).optional(),
});

const ynabScheduledSubtransactionSchema = z.object({
	id: z.string().min(1),
	scheduled_transaction_id: z.string().optional(),
	amount: z.number(),
	memo: z.string().nullable().optional(),
	payee_id: z.string().nullable().optional(),
	payee_name: z.string().nullable().optional(),
	category_id: z.string().nullable().optional(),
	category_name: z.string().nullable().optional(),
	transfer_account_id: z.string().nullable().optional(),
	flag_color: z.string().nullable().optional(),
	flag_name: z.string().nullable().optional(),
	deleted: z.boolean().optional(),
});

const ynabScheduledTransactionSchema = z.object({
	id: z.string().min(1),
	date_first: z.string().nullable().optional(),
	date_next: z.string().nullable().optional(),
	frequency: z.string().nullable().optional(),
	amount: z.number(),
	memo: z.string().nullable().optional(),
	flag_color: z.string().nullable().optional(),
	flag_name: z.string().nullable().optional(),
	account_id: z.string().min(1),
	payee_id: z.string().nullable().optional(),
	payee_name: z.string().nullable().optional(),
	category_id: z.string().nullable().optional(),
	category_name: z.string().nullable().optional(),
	transfer_account_id: z.string().nullable().optional(),
	deleted: z.boolean().optional(),
	subtransactions: z.array(ynabScheduledSubtransactionSchema).optional(),
	scheduled_subtransactions: z
		.array(ynabScheduledSubtransactionSchema)
		.optional(),
});

const ynabMonthCategorySchema = z.object({
	id: z.string().min(1),
	budgeted: z.number(),
	deleted: z.boolean().optional(),
});

const ynabMonthSchema = z.object({
	month: z.string(),
	deleted: z.boolean().optional(),
	categories: z.array(ynabMonthCategorySchema).optional(),
});

const ynabPlanSchema = z.object({
	id: z.string().min(1),
	name: z.string(),
	currency_format: ynabCurrencyFormatSchema,
	accounts: z.array(ynabAccountSchema).default([]),
	category_groups: z.array(ynabCategoryGroupSchema).default([]),
	categories: z.array(ynabCategorySchema).default([]),
	payees: z.array(ynabPayeeSchema).default([]),
	transactions: z.array(ynabTransactionSchema).default([]),
	subtransactions: z.array(ynabSubtransactionSchema).default([]),
	scheduled_transactions: z.array(ynabScheduledTransactionSchema).default([]),
	scheduled_subtransactions: z
		.array(ynabScheduledSubtransactionSchema)
		.default([]),
	months: z.array(ynabMonthSchema).default([]),
});

const ynabPlanResponseSchema = z.object({
	data: z.object({
		plan: ynabPlanSchema.optional(),
		budget: ynabPlanSchema.optional(),
	}),
});

export type YnabPlanSnapshot = z.infer<typeof ynabPlanSchema>;
type YnabSubtransaction = z.infer<typeof ynabSubtransactionSchema>;
type YnabScheduledTransaction = z.infer<typeof ynabScheduledTransactionSchema>;
type YnabScheduledSubtransaction = z.infer<
	typeof ynabScheduledSubtransactionSchema
>;

function pluralize(count: number, singular: string, plural: string): string {
	return count === 1 ? singular : plural;
}

function wasOrWere(count: number): string {
	return pluralize(count, "was", "were");
}

function buildPinnedYnabUrl(path: string): string {
	const url = new URL(`${YNAB_API_BASE_URL}${path}`);
	if (
		url.origin !== YNAB_API_ORIGIN ||
		url.pathname !== `/v1${path}` ||
		url.search !== "" ||
		url.hash !== ""
	) {
		throw new YnabApiError(400, "Invalid YNAB API request path.");
	}
	return url.toString();
}

function mapUpstreamStatusToError(status: number): YnabApiError {
	if (status === 401) {
		return new YnabApiError(
			401,
			"YNAB rejected the Personal Access Token. Check that the token is valid and active.",
		);
	}
	if (status === 403) {
		return new YnabApiError(
			403,
			"YNAB denied access to this resource. Check your Personal Access Token permissions.",
		);
	}
	if (status === 404) {
		return new YnabApiError(404, "The selected YNAB plan was not found.");
	}
	if (status === 429) {
		return new YnabApiError(
			429,
			"YNAB API rate limit reached. Wait a moment and try again.",
		);
	}
	if (status >= 500) {
		return new YnabApiError(
			502,
			"YNAB API is temporarily unavailable. Please try again later.",
		);
	}
	return new YnabApiError(502, "YNAB API returned an unexpected error.");
}

async function fetchPinnedYnabJson(
	path: string,
	accessToken: string,
	options?: YnabRequestOptions,
): Promise<unknown> {
	const token = accessToken.trim();
	if (!token) {
		throw new YnabApiError(400, "YNAB Personal Access Token is required.");
	}

	const url = buildPinnedYnabUrl(path);
	const timeoutMs = options?.timeoutMs ?? DEFAULT_YNAB_TIMEOUT_MS;
	const controller = new AbortController();
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		controller.abort();
	}, timeoutMs);

	try {
		let response: Response;
		try {
			response = await fetch(url, {
				method: "GET",
				redirect: "manual",
				headers: {
					Authorization: `Bearer ${token}`,
					Accept: "application/json",
				},
				signal: controller.signal,
			});
		} catch (error) {
			if (
				timedOut ||
				(error instanceof DOMException && error.name === "AbortError")
			) {
				throw new YnabApiError(
					504,
					"YNAB API request timed out. Please try again.",
				);
			}
			throw new YnabApiError(
				502,
				"Could not reach the YNAB API. Check your network connection and try again.",
			);
		}

		if (
			response.type === "opaqueredirect" ||
			(response.status >= 300 && response.status < 400)
		) {
			throw new YnabApiError(
				502,
				"YNAB API returned an unexpected redirect response.",
			);
		}

		if (!response.ok) {
			throw mapUpstreamStatusToError(response.status);
		}

		try {
			return await response.json();
		} catch (error) {
			if (
				timedOut ||
				(error instanceof DOMException && error.name === "AbortError")
			) {
				throw new YnabApiError(
					504,
					"YNAB API request timed out. Please try again.",
				);
			}
			throw new YnabApiError(502, "YNAB API returned an unreadable response.");
		}
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Lists sanitized YNAB plans using an in-memory Personal Access Token.
 * Hard-pinned to `GET https://api.ynab.com/v1/plans`.
 */
export async function listYnabPlans(
	accessToken: string,
	options?: YnabRequestOptions,
): Promise<YnabPlanSummary[]> {
	const raw = await fetchPinnedYnabJson("/plans", accessToken, options);
	const parsed = ynabPlansResponseSchema.safeParse(raw);
	const plans = parsed.success
		? (parsed.data.data.plans ?? parsed.data.data.budgets)
		: undefined;
	if (!plans) {
		throw new YnabApiError(
			502,
			"YNAB API returned an unexpected plans payload.",
		);
	}
	return plans.map((plan) => ({
		id: plan.id,
		name: plan.name.trim() || "Untitled YNAB Plan",
		lastModifiedOn: normalizeYnabText(plan.last_modified_on),
		currencyCode:
			normalizeYnabText(plan.currency_format?.iso_code)?.toUpperCase() ?? null,
	}));
}

/**
 * Fetches a full YNAB plan snapshot using an in-memory Personal Access Token.
 * Validates `planId` strictly against path traversal and pins to
 * `GET https://api.ynab.com/v1/plans/{plan_id}`.
 */
export async function fetchYnabPlan(
	accessToken: string,
	planId: string,
	options?: YnabRequestOptions,
): Promise<YnabPlanSnapshot> {
	const trimmedPlanId = planId.trim();
	if (!isValidYnabPlanId(trimmedPlanId)) {
		throw new YnabApiError(400, "Invalid YNAB plan identifier.");
	}
	const raw = await fetchPinnedYnabJson(
		`/plans/${trimmedPlanId}`,
		accessToken,
		options,
	);
	const parsed = ynabPlanResponseSchema.safeParse(raw);
	const plan = parsed.success
		? (parsed.data.data.plan ?? parsed.data.data.budget)
		: undefined;
	if (!plan) {
		throw new YnabApiError(
			502,
			"YNAB API returned an unexpected plan payload.",
		);
	}
	return plan;
}

/**
 * Maps a full YNAB Direct API plan snapshot into the source-independent
 * **Zero-Based Mode** `NormalizedBudgetImport` IR plus preview metadata and
 * non-blocking warnings.
 */
export function mapYnabPlanToNormalizedImport(
	plan: YnabPlanSnapshot,
	options: YnabImportOptions = {},
): MigrationParseResult {
	const lineOfCreditAsCreditCard = new Set(
		options.lineOfCreditAsCreditCard ?? [],
	);
	// Only the cross-boundary scheduled-transfer Category rule depends on the
	// target Budget Mode at mapping time; the rest of the conversion is
	// `applyYnabTargetMode`'s.
	const targetMode = options.targetMode ?? IMPORT_BUDGET_MODE;
	const currency =
		normalizeYnabText(plan.currency_format?.iso_code)?.toUpperCase() ?? "USD";
	const warnings: MigrationWarning[] = [];

	// 1. Accounts
	const accounts: NormalizedAccount[] = [];
	const accountByRef = new Map<string, NormalizedAccount>();
	const accountMetadata = new Map<string, MigrationAccountPreviewMetadata>();
	const loanAccountNames: string[] = [];
	const unknownAccountNames: string[] = [];

	for (const rawAccount of plan.accounts) {
		if (rawAccount.deleted) continue;
		const mapped = mapYnabAccountType(
			rawAccount.type,
			{ onBudget: rawAccount.on_budget, balance: rawAccount.balance },
			{ asCreditCard: lineOfCreditAsCreditCard.has(rawAccount.id) },
		);
		const name = rawAccount.name.trim() || "Untitled Account";
		const notes =
			mapped.isLoan && mapped.loanSubtypeLabel
				? formatYnabLoanNotes({
						existingNote: rawAccount.note,
						loanSubtypeLabel: mapped.loanSubtypeLabel,
						debtInterestRates: rawAccount.debt_interest_rates,
						debtMinimumPayments: rawAccount.debt_minimum_payments,
						currency,
					})
				: normalizeYnabText(rawAccount.note);

		if (mapped.isLoan) loanAccountNames.push(name);
		if (mapped.unknownType)
			unknownAccountNames.push(`${name} (${rawAccount.type})`);

		const account: NormalizedAccount = {
			ref: rawAccount.id,
			name,
			type: mapped.type,
			onBudget: mapped.onBudget,
			closed: Boolean(rawAccount.closed),
			notes,
			loanTerms: null,
			sortOrder: accounts.length,
			sourceBalance: milliunitsToMinor(rawAccount.balance, currency),
		};
		accounts.push(account);
		accountByRef.set(account.ref, account);
		accountMetadata.set(account.ref, {
			sourceAccountType: mapped.sourceAccountType,
			canOverrideAsCreditCard: mapped.canOverrideAsCreditCard,
		});
	}

	if (loanAccountNames.length > 0) {
		const noun = loanAccountNames.length === 1 ? "account" : "accounts";
		warnings.push({
			code: "ynab_loan_accounts_mapped_to_tracking",
			message: `${loanAccountNames.length} YNAB loan ${noun} (${loanAccountNames.join(", ")}) will be imported as Tracking Accounts (Other Liability) with loan subtype, APR, and minimum monthly payment saved in account notes.`,
		});
	}
	if (unknownAccountNames.length > 0) {
		warnings.push({
			code: "ynab_unknown_account_types",
			message: `Mapped unrecognized YNAB account types by on-budget status: ${unknownAccountNames.join(", ")}.`,
		});
	}

	// 2. Category Groups & Categories + 1:1 Credit Card Payment Categories
	const rawCategoriesById = new Map<
		string,
		z.infer<typeof ynabCategorySchema> & { category_group_id: string }
	>();
	for (const group of plan.category_groups) {
		for (const cat of group.categories ?? []) {
			if (!rawCategoriesById.has(cat.id)) {
				rawCategoriesById.set(cat.id, {
					...cat,
					category_group_id: cat.category_group_id ?? group.id,
				});
			}
		}
	}
	for (const cat of plan.categories) {
		if (!cat.category_group_id) continue;
		if (!rawCategoriesById.has(cat.id)) {
			rawCategoriesById.set(cat.id, {
				...cat,
				category_group_id: cat.category_group_id,
			});
		}
	}
	const allRawCategories = [...rawCategoriesById.values()];

	const internalGroupIds = new Set<string>();
	const inflowOrInternalCategoryIds = new Set<string>();
	let ynabCcGroup: z.infer<typeof ynabCategoryGroupSchema> | null = null;
	const keptRegularGroups: NormalizedCategoryGroup[] = [];
	const groupByRef = new Map<string, NormalizedCategoryGroup>();

	for (const rawGroup of plan.category_groups) {
		if (rawGroup.deleted) continue;
		if (isYnabInternalMasterGroup(rawGroup.name)) {
			internalGroupIds.add(rawGroup.id);
			continue;
		}
		if (rawGroup.name.trim().toLowerCase() === "credit card payments") {
			ynabCcGroup = rawGroup;
			continue;
		}
		const group: NormalizedCategoryGroup = {
			ref: rawGroup.id,
			name: rawGroup.name.trim() || "Untitled Group",
			kind: "expense",
			sortOrder: keptRegularGroups.length,
			isHidden: Boolean(rawGroup.hidden),
			budgetingScope: BUDGETING_SCOPE_NOT_CONFIGURED,
			flexBucket: FLEX_BUCKET_NOT_CONFIGURED,
			rollover: ROLLOVER_NOT_CONFIGURED,
		};
		keptRegularGroups.push(group);
		groupByRef.set(group.ref, group);
	}

	for (const rawCat of allRawCategories) {
		if (
			internalGroupIds.has(rawCat.category_group_id) ||
			isYnabReadyToAssignCategory(rawCat.name)
		) {
			inflowOrInternalCategoryIds.add(rawCat.id);
		}
	}

	const creditCardAccounts = accounts.filter(
		(account) => account.type === "credit_card" && account.onBudget,
	);
	const ynabCcCategoryIds = new Set<string>();
	const ynabCcCategories = ynabCcGroup
		? allRawCategories.filter((cat) => {
				if (cat.deleted) return false;
				const belongsToCcGroup =
					cat.category_group_id === ynabCcGroup?.id ||
					cat.original_category_group_id === ynabCcGroup?.id;
				if (belongsToCcGroup) ynabCcCategoryIds.add(cat.id);
				return belongsToCcGroup;
			})
		: [];

	const categoryGroups: NormalizedCategoryGroup[] = [];
	const categories: NormalizedCategory[] = [];
	const keptCategoryIds = new Set<string>();

	if (creditCardAccounts.length > 0) {
		const ccGroupRef = ynabCcGroup?.id ?? "ynab:cc-payment-group";
		const ccGroup: NormalizedCategoryGroup = {
			ref: ccGroupRef,
			name: "Credit Card Payments",
			kind: "cc_payment",
			sortOrder: 0,
			isHidden: Boolean(ynabCcGroup?.hidden),
			budgetingScope: BUDGETING_SCOPE_NOT_CONFIGURED,
			flexBucket: FLEX_BUCKET_NOT_CONFIGURED,
			rollover: ROLLOVER_NOT_CONFIGURED,
		};
		categoryGroups.push(ccGroup);

		const matchedYnabCcCatIds = new Set<string>();
		let ccCatOrder = 0;

		for (const card of creditCardAccounts) {
			const normalizedCardName = card.name.trim().toLowerCase();
			const matched = ynabCcCategories.find(
				(cat) =>
					!matchedYnabCcCatIds.has(cat.id) &&
					cat.name.trim().toLowerCase() === normalizedCardName,
			);
			if (matched) {
				matchedYnabCcCatIds.add(matched.id);
				categories.push({
					ref: matched.id,
					groupRef: ccGroupRef,
					name: matched.name.trim() || card.name,
					sortOrder: ccCatOrder++,
					isHidden: Boolean(matched.hidden || ccGroup.isHidden),
					notes: normalizeYnabText(matched.note),
					flexBucket: FLEX_BUCKET_NOT_CONFIGURED,
					rollover: ROLLOVER_NOT_CONFIGURED,
					linkedAccountRef: card.ref,
				});
				keptCategoryIds.add(matched.id);
			} else {
				const syntheticRef = `ynab:cc-payment:${card.ref}`;
				categories.push({
					ref: syntheticRef,
					groupRef: ccGroupRef,
					name: card.name,
					sortOrder: ccCatOrder++,
					isHidden: card.closed,
					notes: null,
					flexBucket: FLEX_BUCKET_NOT_CONFIGURED,
					rollover: ROLLOVER_NOT_CONFIGURED,
					linkedAccountRef: card.ref,
				});
				keptCategoryIds.add(syntheticRef);
			}
		}
	}

	const groupCatCounts = new Map<string, number>();
	for (const rawCat of allRawCategories) {
		if (rawCat.deleted) continue;
		if (inflowOrInternalCategoryIds.has(rawCat.id)) continue;
		if (keptCategoryIds.has(rawCat.id)) continue;
		// Do not duplicate unlinked CC payment categories (e.g. a hidden
		// lineOfCredit payment category) as expense categories under Hidden Categories.
		if (ynabCcCategoryIds.has(rawCat.id)) continue;
		const group = groupByRef.get(rawCat.category_group_id);
		if (!group) continue;
		const order = groupCatCounts.get(group.ref) ?? 0;
		groupCatCounts.set(group.ref, order + 1);
		categories.push({
			ref: rawCat.id,
			groupRef: group.ref,
			name: rawCat.name.trim() || "Untitled Category",
			sortOrder: order,
			isHidden: Boolean(rawCat.hidden || group.isHidden),
			notes: normalizeYnabText(rawCat.note),
			flexBucket: FLEX_BUCKET_NOT_CONFIGURED,
			rollover: ROLLOVER_NOT_CONFIGURED,
			linkedAccountRef: null,
		});
		keptCategoryIds.add(rawCat.id);
	}

	for (const group of keptRegularGroups) {
		if (
			group.name.toLowerCase() === "hidden categories" &&
			(groupCatCounts.get(group.ref) ?? 0) === 0
		) {
			continue;
		}
		categoryGroups.push({
			...group,
			sortOrder: categoryGroups.length,
		});
	}

	// 3. Payees (skipping deleted and synthetic transfer payees)
	const payees: NormalizedPayee[] = [];
	const keptPayeeIds = new Set<string>();
	const payeeRefByFoldedName = new Map<string, string>();
	const transferAccountByPayeeId = new Map<string, string>();

	for (const rawPayee of plan.payees) {
		// Record transfer payees even when deleted (deleting an account in YNAB
		// marks its transfer payee deleted too) so scheduled rows referencing
		// them by payee_id still detect orphaned transfers instead of silently
		// dropping the transfer or synthesizing a regular Payee.
		if (rawPayee.transfer_account_id) {
			transferAccountByPayeeId.set(rawPayee.id, rawPayee.transfer_account_id);
			continue;
		}
		if (rawPayee.deleted) continue;
		if (isYnabTransferPayeeName(rawPayee.name)) continue;
		const name = rawPayee.name.trim();
		if (!name) continue;
		payees.push({
			ref: rawPayee.id,
			name,
			autoCategoryRef: null,
			autoCategoryMode: "auto_learn",
			isHidden: false,
		});
		keptPayeeIds.add(rawPayee.id);
		const folded = foldPayeeName(name);
		if (!payeeRefByFoldedName.has(folded)) {
			payeeRefByFoldedName.set(folded, rawPayee.id);
		}
	}

	function resolvePayeeRef(
		payeeId: string | null | undefined,
		payeeName: string | null | undefined,
		isTransfer: boolean,
	): string | null {
		if (isTransfer) return null;
		if (payeeId && keptPayeeIds.has(payeeId)) return payeeId;
		const name = normalizeYnabText(payeeName);
		if (!name || isYnabTransferPayeeName(name)) return null;
		const folded = foldPayeeName(name);
		const existing = payeeRefByFoldedName.get(folded);
		if (existing) return existing;
		const syntheticRef = `ynab:payee:${payees.length}`;
		payees.push({
			ref: syntheticRef,
			name,
			autoCategoryRef: null,
			autoCategoryMode: "auto_learn",
			isHidden: false,
		});
		keptPayeeIds.add(syntheticRef);
		payeeRefByFoldedName.set(folded, syntheticRef);
		return syntheticRef;
	}

	function resolveKeptCategoryId(
		categoryId: string | null | undefined,
	): string | null {
		if (!categoryId) return null;
		if (inflowOrInternalCategoryIds.has(categoryId)) return null;
		if (!keptCategoryIds.has(categoryId)) return null;
		return categoryId;
	}

	function resolveCategoryRef(
		categoryId: string | null | undefined,
		sourceAccount: NormalizedAccount,
		transferTargetAccount: NormalizedAccount | undefined,
	): string | null {
		const kept = resolveKeptCategoryId(categoryId);
		if (!kept) return null;
		// Budget-to-budget transfers carry no Category in Zero-Based Mode;
		// tracking-side rows carry no Category either.
		if (!sourceAccount.onBudget) return null;
		if (transferTargetAccount?.onBudget) return null;
		return kept;
	}

	/**
	 * Resolves a Scheduled Transaction row's Category under the shared
	 * `scheduledTransferCategoryRule`. `missingRequiredCategory` marks a row the
	 * service could never post: it needs a Category but none survives the import.
	 */
	function resolveScheduledCategory(
		categoryId: string | null | undefined,
		sourceAccount: NormalizedAccount,
		transferTargetAccount: NormalizedAccount | undefined,
	): { categoryRef: string | null; missingRequiredCategory: boolean } {
		const rule: ScheduledTransferCategoryRule = scheduledTransferCategoryRule(
			sourceAccount,
			transferTargetAccount,
			targetMode,
		);
		if (rule === "drop") {
			return { categoryRef: null, missingRequiredCategory: false };
		}
		const categoryRef = resolveKeptCategoryId(categoryId);
		return {
			categoryRef,
			missingRequiredCategory: rule === "required" && categoryRef === null,
		};
	}

	// 4. Transactions, Subtransactions (top-level & nested), Transfers, Flags -> Tags
	const keptTransactions = plan.transactions.filter(
		(tx) => !tx.deleted && accountByRef.has(tx.account_id),
	);
	const keptTxById = new Map(keptTransactions.map((tx) => [tx.id, tx]));

	const subtransactionsByParent = new Map<string, YnabSubtransaction[]>();
	const seenSubIds = new Set<string>();

	const collectSub = (parentId: string, sub: YnabSubtransaction) => {
		if (sub.deleted) return;
		if (!keptTxById.has(parentId)) return;
		if (seenSubIds.has(sub.id)) return;
		seenSubIds.add(sub.id);
		const list = subtransactionsByParent.get(parentId) ?? [];
		list.push(sub);
		subtransactionsByParent.set(parentId, list);
	};

	for (const sub of plan.subtransactions) {
		if (sub.transaction_id) collectSub(sub.transaction_id, sub);
	}
	for (const tx of keptTransactions) {
		for (const sub of tx.subtransactions ?? []) {
			collectSub(tx.id, sub);
		}
	}

	// Non-split counterparts indexed by transfer_transaction_id (subtransaction ID
	// or split parent ID) so Pass 1 can pair split lines whose own
	// transfer_transaction_id is omitted.
	const counterpartBySubId = new Map<
		string,
		(typeof keptTransactions)[number]
	>();
	const counterpartsByParentId = new Map<
		string,
		Array<(typeof keptTransactions)[number]>
	>();
	for (const tx of keptTransactions) {
		if ((subtransactionsByParent.get(tx.id)?.length ?? 0) > 0) continue;
		if (!tx.transfer_transaction_id) continue;
		if (seenSubIds.has(tx.transfer_transaction_id)) {
			counterpartBySubId.set(tx.transfer_transaction_id, tx);
		} else if (subtransactionsByParent.has(tx.transfer_transaction_id)) {
			const list = counterpartsByParentId.get(tx.transfer_transaction_id) ?? [];
			list.push(tx);
			counterpartsByParentId.set(tx.transfer_transaction_id, list);
		}
	}

	// Pair reciprocal transfers (both split transfers and regular transfers)
	const txTransferRef = new Map<string, string>();
	const splitTransferRef = new Map<string, string>();
	let orphanedTransferCount = 0;

	// First pass: split transfers
	for (const tx of keptTransactions) {
		const subs = subtransactionsByParent.get(tx.id) ?? [];
		const parentCounterparts = counterpartsByParentId.get(tx.id) ?? [];
		for (const sub of subs) {
			if (!sub.transfer_transaction_id) {
				if (!sub.transfer_account_id) continue;
				const subIdMatch = counterpartBySubId.get(sub.id);
				const eligibleSubIdMatch =
					subIdMatch &&
					subIdMatch.id !== tx.id &&
					!txTransferRef.has(subIdMatch.id) &&
					sub.transfer_account_id === subIdMatch.account_id
						? subIdMatch
						: undefined;
				const eligibleParentMatches = parentCounterparts.filter(
					(candidate) =>
						candidate.id !== tx.id &&
						!txTransferRef.has(candidate.id) &&
						candidate.account_id === sub.transfer_account_id,
				);
				const fallbackCounterpart =
					eligibleSubIdMatch ??
					eligibleParentMatches.find(
						(candidate) => candidate.amount === -sub.amount,
					) ??
					eligibleParentMatches[0];
				if (fallbackCounterpart) {
					splitTransferRef.set(sub.id, fallbackCounterpart.id);
					txTransferRef.set(fallbackCounterpart.id, tx.id);
				} else {
					orphanedTransferCount += 1;
				}
				continue;
			}
			const counterpart = keptTxById.get(sub.transfer_transaction_id);
			const counterpartSubs = counterpart
				? (subtransactionsByParent.get(counterpart.id) ?? [])
				: [];
			const counterpartPointsBack =
				counterpart !== undefined &&
				counterpart.id !== tx.id &&
				counterpartSubs.length === 0 &&
				!txTransferRef.has(counterpart.id) &&
				(counterpart.transfer_transaction_id === tx.id ||
					counterpart.transfer_transaction_id === sub.id ||
					(counterpart.transfer_transaction_id == null &&
						counterpart.transfer_account_id === tx.account_id));

			if (counterpart && counterpartPointsBack) {
				splitTransferRef.set(sub.id, counterpart.id);
				txTransferRef.set(counterpart.id, tx.id);
			} else {
				orphanedTransferCount += 1;
			}
		}
	}

	// Second pass: regular (non-split) transfers
	for (const tx of keptTransactions) {
		const subs = subtransactionsByParent.get(tx.id) ?? [];
		if (subs.length > 0) continue;
		if (txTransferRef.has(tx.id)) continue;
		if (!tx.transfer_transaction_id) continue;

		const other = keptTxById.get(tx.transfer_transaction_id);
		const otherSubs = other
			? (subtransactionsByParent.get(other.id) ?? [])
			: [];
		if (
			other &&
			other.id !== tx.id &&
			otherSubs.length === 0 &&
			!txTransferRef.has(other.id) &&
			other.transfer_transaction_id === tx.id
		) {
			txTransferRef.set(tx.id, other.id);
			txTransferRef.set(other.id, tx.id);
		} else {
			orphanedTransferCount += 1;
		}
	}

	if (orphanedTransferCount > 0) {
		warnings.push({
			code: "ynab_orphaned_transfers_unlinked",
			message: `${orphanedTransferCount} transfer ${pluralize(orphanedTransferCount, "link", "links")} pointed to a missing or deleted counterpart and ${wasOrWere(orphanedTransferCount)} imported as unlinked transactions.`,
		});
	}

	const flagRegistry = createYnabFlagTagRegistry();
	const seenImportIds = new Set<string>();
	const transactions: NormalizedTransaction[] = [];

	function registerSplitFlagTag(
		flagColor: string | null | undefined,
		flagName: string | null | undefined,
		rowCountedFlagRefs: Set<string>,
	): string | null {
		const peeked = flagRegistry.register(flagColor, flagName, {
			countTransaction: false,
		});
		const tagRef =
			peeked && !rowCountedFlagRefs.has(peeked)
				? flagRegistry.register(flagColor, flagName, {
						countTransaction: true,
					})
				: peeked;
		if (tagRef) rowCountedFlagRefs.add(tagRef);
		return tagRef;
	}

	function resolveTransferTargetAccount(
		transferRef: string | null,
		fallbackAccountId: string | null | undefined,
	): NormalizedAccount | undefined {
		const counterpart = transferRef ? keptTxById.get(transferRef) : undefined;
		if (counterpart) return accountByRef.get(counterpart.account_id);
		return fallbackAccountId ? accountByRef.get(fallbackAccountId) : undefined;
	}

	for (const rawTx of keptTransactions) {
		const account = accountByRef.get(rawTx.account_id);
		if (!account) continue;

		const rawSubs = subtransactionsByParent.get(rawTx.id) ?? [];
		const parentAmount = milliunitsToMinor(rawTx.amount, currency);
		const transferRef =
			rawSubs.length === 0 ? (txTransferRef.get(rawTx.id) ?? null) : null;
		const transferTargetAccount = resolveTransferTargetAccount(
			transferRef,
			rawTx.transfer_account_id,
		);

		const txCountedFlagRefs = new Set<string>();
		const flagTagRef = flagRegistry.register(rawTx.flag_color, rawTx.flag_name);
		if (flagTagRef) txCountedFlagRefs.add(flagTagRef);

		const splitAmounts = reconcileSplitMinorAmounts(
			parentAmount,
			rawSubs.map((sub) => ({
				milliunits: sub.amount,
				isTransfer: splitTransferRef.has(sub.id),
			})),
			currency,
		);

		const splits: NormalizedSplit[] = rawSubs.map((sub, index) => {
			const subTransferRef = splitTransferRef.get(sub.id) ?? null;
			const subTargetAccount = resolveTransferTargetAccount(
				subTransferRef,
				sub.transfer_account_id,
			);
			const subFlagTag = registerSplitFlagTag(
				sub.flag_color,
				sub.flag_name,
				txCountedFlagRefs,
			);

			return {
				ref: sub.id,
				categoryRef: resolveCategoryRef(
					sub.category_id,
					account,
					subTargetAccount,
				),
				payeeRef: resolvePayeeRef(
					sub.payee_id,
					sub.payee_name,
					subTransferRef !== null || sub.transfer_account_id != null,
				),
				transferRef: subTransferRef,
				amount: splitAmounts[index],
				memo: normalizeYnabText(sub.memo),
				tagRefs: subFlagTag ? [subFlagTag] : [],
			};
		});

		const { cleared, reconciled } = mapYnabClearedState(rawTx.cleared);

		let importId = normalizeYnabText(rawTx.import_id);
		if (importId !== null) {
			const dedupeKey = `${account.ref}\u0000${importId}`;
			if (seenImportIds.has(dedupeKey)) {
				importId = null;
			} else {
				seenImportIds.add(dedupeKey);
			}
		}

		transactions.push({
			ref: rawTx.id,
			accountRef: account.ref,
			date: rawTx.date.slice(0, 10),
			amount: parentAmount,
			payeeRef: resolvePayeeRef(
				rawTx.payee_id,
				rawTx.payee_name,
				transferRef !== null || rawTx.transfer_account_id != null,
			),
			categoryRef:
				splits.length > 0
					? null
					: resolveCategoryRef(
							rawTx.category_id,
							account,
							transferTargetAccount,
						),
			memo: normalizeYnabText(rawTx.memo),
			originalStatement: normalizeYnabText(
				rawTx.import_payee_name_original ?? rawTx.import_payee_name,
			),
			cleared,
			reconciled,
			transferRef,
			reviewStatus: mapYnabApprovedStatus(rawTx.approved),
			reviewNote: null,
			isHidden: false,
			entryKind: "normal",
			importId,
			externalTransactionId: null,
			matchState: "none",
			matchedPreviousSnapshot: null,
			transferPairSnapshot: null,
			transferPairUnlinked: false,
			scheduleRef: null,
			createdAt: null,
			tagRefs: flagTagRef ? [flagTagRef] : [],
			splits,
		});
	}

	// 5. Scheduled Transactions & Subtransactions (top-level & nested, sharing Flag -> Tag registry)
	const keptScheduledById = new Map<string, YnabScheduledTransaction>();
	for (const rawSched of plan.scheduled_transactions) {
		if (rawSched.deleted) continue;
		if (!accountByRef.has(rawSched.account_id)) continue;
		if (!keptScheduledById.has(rawSched.id)) {
			keptScheduledById.set(rawSched.id, rawSched);
		}
	}

	const scheduledSubsByParent = new Map<
		string,
		YnabScheduledSubtransaction[]
	>();
	const seenScheduledSubIds = new Set<string>();
	const collectScheduledSub = (
		parentId: string,
		sub: YnabScheduledSubtransaction,
	) => {
		if (sub.deleted) return;
		if (!keptScheduledById.has(parentId)) return;
		if (seenScheduledSubIds.has(sub.id)) return;
		seenScheduledSubIds.add(sub.id);
		const list = scheduledSubsByParent.get(parentId) ?? [];
		list.push(sub);
		scheduledSubsByParent.set(parentId, list);
	};

	for (const sub of plan.scheduled_subtransactions) {
		if (sub.scheduled_transaction_id) {
			collectScheduledSub(sub.scheduled_transaction_id, sub);
		}
	}
	for (const sched of keptScheduledById.values()) {
		for (const sub of sched.subtransactions ?? []) {
			collectScheduledSub(sched.id, sub);
		}
		for (const sub of sched.scheduled_subtransactions ?? []) {
			collectScheduledSub(sched.id, sub);
		}
	}

	const scheduledTransactions: NormalizedScheduledTransaction[] = [];
	const skippedSchedules: string[] = [];
	const manualPostSchedules: string[] = [];
	let orphanedScheduledTransferCount = 0;

	function resolveScheduledTransferAccount(
		rawTransferAccountId: string | null | undefined,
		payeeId: string | null | undefined,
		sourceAccountRef: string,
	): {
		targetRef: string | null;
		targetAccount: NormalizedAccount | undefined;
		wasTransfer: boolean;
	} {
		const candidateId =
			rawTransferAccountId ??
			(payeeId ? transferAccountByPayeeId.get(payeeId) : undefined) ??
			null;
		if (!candidateId) {
			return { targetRef: null, targetAccount: undefined, wasTransfer: false };
		}
		if (candidateId === sourceAccountRef || !accountByRef.has(candidateId)) {
			orphanedScheduledTransferCount += 1;
			return { targetRef: null, targetAccount: undefined, wasTransfer: true };
		}
		return {
			targetRef: candidateId,
			targetAccount: accountByRef.get(candidateId),
			wasTransfer: true,
		};
	}

	for (const rawSched of keptScheduledById.values()) {
		const account = accountByRef.get(rawSched.account_id);
		if (!account) continue;

		const label = normalizeYnabText(rawSched.memo) ?? rawSched.id;
		const frequency = mapYnabScheduleFrequency(rawSched.frequency);
		if (!frequency) {
			skippedSchedules.push(
				`${label} (unsupported frequency "${rawSched.frequency ?? ""}")`,
			);
			continue;
		}
		const rawDate =
			normalizeYnabText(rawSched.date_next) ??
			normalizeYnabText(rawSched.date_first);
		const nextDate = rawDate ? rawDate.slice(0, 10) : null;
		if (!nextDate || !isValidDay(nextDate)) {
			skippedSchedules.push(`${label} (invalid date "${rawDate ?? ""}")`);
			continue;
		}
		const rawFirstDate = normalizeYnabText(rawSched.date_first);
		const firstDate = rawFirstDate ? rawFirstDate.slice(0, 10) : null;

		const rawSubs = scheduledSubsByParent.get(rawSched.id) ?? [];
		const parentAmount = milliunitsToMinor(rawSched.amount, currency);

		// Scheduled rows are not transactions: keep them out of the flag count.
		const schedFlagTagRef = flagRegistry.register(
			rawSched.flag_color,
			rawSched.flag_name,
			{ countTransaction: false },
		);

		const splitTransferInfo = rawSubs.map((sub) =>
			resolveScheduledTransferAccount(
				sub.transfer_account_id,
				sub.payee_id,
				account.ref,
			),
		);
		const splitAmounts = reconcileSplitMinorAmounts(
			parentAmount,
			rawSubs.map((sub, index) => ({
				milliunits: sub.amount,
				isTransfer: splitTransferInfo[index].targetRef !== null,
			})),
			currency,
		);

		let needsManualPost = false;
		const splits: NormalizedScheduledSplit[] = rawSubs.map((sub, index) => {
			const xfer = splitTransferInfo[index];
			const subFlagTag = flagRegistry.register(sub.flag_color, sub.flag_name, {
				countTransaction: false,
			});
			const { categoryRef, missingRequiredCategory } = resolveScheduledCategory(
				sub.category_id,
				account,
				xfer.targetAccount,
			);
			if (missingRequiredCategory) needsManualPost = true;

			return {
				ref: sub.id,
				categoryRef,
				payeeRef: resolvePayeeRef(
					sub.payee_id,
					sub.payee_name,
					xfer.wasTransfer,
				),
				transferAccountRef: xfer.targetRef,
				amount: splitAmounts[index],
				memo: normalizeYnabText(sub.memo),
				tagRefs: subFlagTag ? [subFlagTag] : [],
			};
		});

		const topTransfer =
			splits.length === 0
				? resolveScheduledTransferAccount(
						rawSched.transfer_account_id,
						rawSched.payee_id,
						account.ref,
					)
				: { targetRef: null, targetAccount: undefined, wasTransfer: false };

		const topCategory =
			splits.length > 0
				? { categoryRef: null, missingRequiredCategory: false }
				: resolveScheduledCategory(
						rawSched.category_id,
						account,
						topTransfer.targetAccount,
					);
		if (topCategory.missingRequiredCategory) needsManualPost = true;
		if (needsManualPost) manualPostSchedules.push(label);

		scheduledTransactions.push({
			ref: rawSched.id,
			accountRef: account.ref,
			transferAccountRef: topTransfer.targetRef,
			frequency,
			intervalDays: null,
			nextDate,
			endDate: null,
			anchorDay: deriveScheduleAnchorDay(frequency, nextDate, firstDate),
			// Zero-Based Mode cannot post a cross-boundary transfer without a
			// Category, so such schedules wait for the user to categorize them.
			autoPost: !needsManualPost,
			status: "active",
			amount: parentAmount,
			payeeRef: resolvePayeeRef(
				rawSched.payee_id,
				rawSched.payee_name,
				topTransfer.wasTransfer,
			),
			categoryRef: topCategory.categoryRef,
			memo: normalizeYnabText(rawSched.memo),
			createdAt: null,
			tagRefs: schedFlagTagRef ? [schedFlagTagRef] : [],
			splits,
			occurrences: [],
		});
	}

	if (skippedSchedules.length > 0) {
		const count = skippedSchedules.length;
		warnings.push({
			code: "ynab_scheduled_transactions_skipped",
			message: `${count} YNAB ${pluralize(count, "Scheduled Transaction", "Scheduled Transactions")} could not be mapped and ${wasOrWere(count)} skipped: ${skippedSchedules.join(", ")}.`,
		});
	}
	if (manualPostSchedules.length > 0) {
		const count = manualPostSchedules.length;
		warnings.push({
			code: "ynab_scheduled_transfers_need_category",
			message: `${count} Scheduled ${pluralize(count, "Transaction", "Transactions")} transferring between a Budget Account and a Tracking Account had no usable Category, which Zero-Based Mode requires to post, so ${pluralize(count, "it was", "they were")} imported with auto-post off: ${manualPostSchedules.join(", ")}. Add a Category to each before posting.`,
		});
	}
	if (orphanedScheduledTransferCount > 0) {
		const count = orphanedScheduledTransferCount;
		warnings.push({
			code: "ynab_scheduled_orphaned_transfers_unlinked",
			message: `${count} Scheduled Transaction ${pluralize(count, "transfer target", "transfer targets")} pointed to a missing, deleted, or identical account and ${wasOrWere(count)} imported without a transfer account.`,
		});
	}

	const { tags, flagTagMappings } = flagRegistry.finalize();

	// 6. Monthly Assigned History
	const assignmentsByKey = new Map<string, NormalizedAssignment>();
	let latestPlanMonth: Month | null = null;
	for (const rawMonth of plan.months) {
		if (rawMonth.deleted) continue;
		const month = rawMonth.month.slice(0, 7);
		if (!isValidMonth(month)) continue;
		if (latestPlanMonth === null || month > latestPlanMonth) {
			latestPlanMonth = month;
		}
		for (const catEntry of rawMonth.categories ?? []) {
			if (catEntry.deleted) continue;
			if (!keptCategoryIds.has(catEntry.id)) continue;
			const assigned = milliunitsToMinor(catEntry.budgeted, currency);
			if (assigned === 0) continue;
			assignmentsByKey.set(`${catEntry.id}\u0000${month}`, {
				categoryRef: catEntry.id,
				month,
				assigned,
			});
		}
	}

	// 7. Targets & Target Snoozes
	const targets: NormalizedTarget[] = [];
	const acceptedTargetRefs = new Set<string>();
	const targetSnoozes: NormalizedTargetSnooze[] = [];
	const seenSnoozeKeys = new Set<string>();
	const skippedTargets: string[] = [];
	const skippedCcSnoozes: string[] = [];
	const skippedOtherSnoozes: string[] = [];

	for (const cat of categories) {
		const rawCat = rawCategoriesById.get(cat.ref);
		if (!rawCat) continue;

		const linkedAccount = cat.linkedAccountRef
			? (accountByRef.get(cat.linkedAccountRef) ?? null)
			: null;
		const mappedGoal = mapYnabCategoryGoalToTarget({
			goal: rawCat,
			currency,
			linkedAccount,
			fallbackStartMonth: latestPlanMonth,
		});
		if (mappedGoal !== null) {
			if (mappedGoal.ok) {
				targets.push({ categoryRef: cat.ref, ...mappedGoal.definition });
				acceptedTargetRefs.add(cat.ref);
			} else {
				skippedTargets.push(`${cat.name} (${mappedGoal.reason})`);
			}
		}

		if (normalizeYnabText(rawCat.goal_snoozed_at) !== null) {
			if (!canSnoozeCategoryTarget(cat.linkedAccountRef)) {
				skippedCcSnoozes.push(cat.name);
			} else if (!acceptedTargetRefs.has(cat.ref)) {
				skippedOtherSnoozes.push(cat.name);
			} else {
				const snoozeMonth = parseYnabSnoozeMonth(rawCat.goal_snoozed_at);
				if (!snoozeMonth) {
					skippedOtherSnoozes.push(cat.name);
				} else {
					const key = `${cat.ref}\u0000${snoozeMonth}`;
					if (!seenSnoozeKeys.has(key)) {
						seenSnoozeKeys.add(key);
						targetSnoozes.push({
							categoryRef: cat.ref,
							month: snoozeMonth,
						});
					}
				}
			}
		}
	}

	// Warn on goals/snoozes attached to unlinked YNAB Credit Card Payment
	// categories (e.g. lineOfCredit) that were not imported as Categories.
	for (const rawCcCat of ynabCcCategories) {
		if (keptCategoryIds.has(rawCcCat.id)) continue;
		const name = rawCcCat.name.trim() || "Untitled Category";
		if (normalizeYnabText(rawCcCat.goal_type) !== null) {
			skippedTargets.push(
				`${name} (unlinked Credit Card Payment Category was not imported)`,
			);
		}
		if (normalizeYnabText(rawCcCat.goal_snoozed_at) !== null) {
			skippedCcSnoozes.push(name);
		}
	}

	if (skippedTargets.length > 0) {
		const noun = pluralize(skippedTargets.length, "Target", "Targets");
		warnings.push({
			code: "ynab_targets_skipped",
			message: `${skippedTargets.length} YNAB Category ${noun} could not be mapped and ${wasOrWere(skippedTargets.length)} skipped: ${skippedTargets.join(", ")}.`,
		});
	}
	if (skippedCcSnoozes.length > 0) {
		const snoozeNoun =
			skippedCcSnoozes.length === 1 ? "Target Snooze" : "Target Snoozes";
		const categoryNoun =
			skippedCcSnoozes.length === 1 ? "Category" : "Categories";
		warnings.push({
			code: "ynab_cc_target_snoozes_skipped",
			message: `Omitted ${snoozeNoun} on Credit Card Payment ${categoryNoun} (${skippedCcSnoozes.join(", ")}): OpenBudget does not allow snoozing Credit Card Payment Category Targets.`,
		});
	}
	if (skippedOtherSnoozes.length > 0) {
		const noun =
			skippedOtherSnoozes.length === 1 ? "Target Snooze" : "Target Snoozes";
		warnings.push({
			code: "ynab_target_snoozes_skipped",
			message: `Skipped ${skippedOtherSnoozes.length} ${noun} without an accepted Target or valid snooze timestamp (${skippedOtherSnoozes.join(", ")}).`,
		});
	}

	const data: NormalizedBudgetImport = {
		budget: {
			name: plan.name.trim() || "YNAB Import",
			currency,
			mode: IMPORT_BUDGET_MODE,
			timezone: "UTC",
			referenceMonthlyIncome: null,
			forecastLayout: "flex",
			flexLayoutInitialized: false,
			flexBudgetRollover: ROLLOVER_NOT_CONFIGURED,
		},
		accounts,
		categoryGroups,
		categories,
		payees,
		tags,
		transactions,
		assignments: [...assignmentsByKey.values()],
		plannedEntries: [],
		rolloverMoves: [],
		rolloverResets: [],
		targets,
		targetSnoozes,
		scheduledTransactions,
		balanceSnapshots: [],
		investmentHoldings: [],
		investmentTransactions: [],
		transactionRules: [],
		focusedViews: [],
		importMappings: [],
		syncedTransactionTombstones: [],
	};

	return {
		ok: true,
		data,
		warnings,
		sourceFormat: null,
		previewMetadata: {
			accounts: accountMetadata,
			flagTagMappings,
		},
	};
}

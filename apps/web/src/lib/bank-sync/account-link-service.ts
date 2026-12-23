/**
 * Mapping a Bank Connection's external accounts 1:1 to OpenBudget accounts
 * (Link to Existing / Create New), the initial backfill, and Sync Now.
 *
 * Linking validates first, then fetches the history (no writes yet), then in
 * one write transaction creates accounts and links, applies the rows through
 * the posted-row pipeline and, for Create New, posts the Starting Balance that
 * makes the cleared balance equal the bank's.
 */
import { and, asc, eq, inArray, isNull, max, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
	bankAccountLink,
	bankConnection,
	budget,
	financialAccount,
	transaction,
} from "@/db/schema";
import { requireBankSyncEnabled } from "@/lib/bank-sync/availability";
import {
	requireBankConnection,
	toBankConnectionDto,
} from "@/lib/bank-sync/bank-connection-service";
import { discardPendingTransactions } from "@/lib/bank-sync/pending-transactions";
import { requireBankSyncOwner } from "@/lib/bank-sync/permissions";
import type { BankAccountLinkRow } from "@/lib/bank-sync/pipeline/types";
import {
	applySyncResult,
	budgetToday,
	cacheHoldingsFxRates,
	type FetchedLink,
	fetchSyncRange,
	openCredentials,
	resolveSyncProvider,
	StaleSyncError,
	type SyncRunnerDeps,
	toSyncRunResult,
} from "@/lib/bank-sync/sync-runner";
import {
	type ConnectionSyncOutcome,
	startManualSync,
} from "@/lib/bank-sync/sync-scheduler";
import { nextScheduledSyncAt } from "@/lib/bank-sync/sync-timing";
import { findExternalAccount } from "@/lib/bank-sync/types";
import {
	allowedSyncModes,
	type BankAccountLinkDto,
	importsTransactions,
	type LinkBankAccountsInput,
	type LinkBankAccountsResult,
	type SyncNowResult,
	type UpdateBankAccountLinkInput,
} from "@/lib/contracts/bank-sync";
import {
	ACCOUNT_TYPES,
	type AccountType,
	addDays,
	type BudgetRole,
	type Day,
	isInvestmentAccountType,
	isOffBudgetOnlyAccountType,
	isValidDay,
	type Minor,
	SYNC_MODES,
	type SyncMode,
} from "@/lib/contracts/common";
import { isHoldingsValuedAccount } from "@/lib/contracts/investments";
import { getVault, type Vault } from "@/lib/crypto/vault";
import { generateId } from "@/lib/id";
import {
	insertAccount,
	postSystemBalanceEntry,
} from "@/lib/services/account-service";
import { catchUpDuePostings } from "@/lib/services/due-postings";
import { disableAutoInterest } from "@/lib/services/loan-account-profile";
import {
	type DbExecutor,
	type LedgerDb,
	ledgerInput,
	requireWriteRole,
	ServiceError,
} from "@/lib/services/payee-service";

/** History a link pulls when nothing earlier sets its Sync Start Date. */
export const DEFAULT_BACKFILL_DAYS = 90;

const day = z.string().refine(isValidDay, "Expected a valid YYYY-MM-DD date");
export const linkBankAccountsInput: z.ZodType<LinkBankAccountsInput> = z.object(
	{
		links: z
			.array(
				z.object({
					externalAccountId: z.string().min(1),
					target: z.discriminatedUnion("kind", [
						z.object({
							kind: z.literal("existing"),
							accountId: z.string().min(1),
						}),
						z.object({
							kind: z.literal("new"),
							name: z.string().trim().min(1, "Enter an account name"),
							type: z.enum(ACCOUNT_TYPES),
						}),
					]),
					syncStartDate: day.optional(),
					syncMode: z.enum(SYNC_MODES).optional(),
				}),
			)
			.min(1, "Choose at least one account to link"),
	},
);

export const updateBankAccountLinkInput: z.ZodType<UpdateBankAccountLinkInput> =
	z.object({ syncMode: z.enum(SYNC_MODES) });

/** The link's Sync Mode: `requested`, or the account type's default. */
function resolveSyncMode(type: AccountType, requested?: SyncMode): SyncMode {
	const allowed = allowedSyncModes(type);
	if (requested && !allowed.includes(requested)) {
		throw new ServiceError(
			422,
			"Balance Only is available only for Tracking Accounts",
		);
	}
	return requested ?? allowed[0];
}

export interface BankAccountLinkServiceDeps
	extends Partial<Omit<SyncRunnerDeps, "vault">> {
	vault?: () => Vault;
	now?: () => Date;
}

export function listBankAccountLinks(
	db: DbExecutor,
	budgetId: string,
): BankAccountLinkDto[] {
	return db
		.select({
			link: bankAccountLink,
			account: { name: financialAccount.name, type: financialAccount.type },
		})
		.from(bankAccountLink)
		.innerJoin(
			bankConnection,
			eq(bankConnection.id, bankAccountLink.bankConnectionId),
		)
		.innerJoin(
			financialAccount,
			eq(financialAccount.id, bankAccountLink.accountId),
		)
		.where(eq(bankConnection.budgetId, budgetId))
		.orderBy(asc(financialAccount.sortOrder), asc(bankAccountLink.id))
		.all()
		.map(({ link, account }) => toBankAccountLinkDto(link, account));
}

function toBankAccountLinkDto(
	link: BankAccountLinkRow,
	account: { name: string; type: AccountType },
): BankAccountLinkDto {
	return {
		id: link.id,
		bankConnectionId: link.bankConnectionId,
		accountId: link.accountId,
		accountName: account.name,
		accountType: account.type,
		externalAccountId: link.externalAccountId,
		syncMode: link.syncMode,
		syncStartDate: link.syncStartDate,
		lastSyncedBalance: link.lastSyncedBalance,
		lastSyncedBalanceAt: link.lastSyncedBalanceAt?.toISOString() ?? null,
		warnings: link.syncWarnings,
	};
}

/** Day after the account's latest transaction, reconciled or not. */
function dayAfterLatestTransaction(db: DbExecutor, accountId: string) {
	const row = db
		.select({ latest: max(transaction.date) })
		.from(transaction)
		.where(eq(transaction.accountId, accountId))
		.get();
	return row?.latest ? addDays(row.latest, 1) : null;
}

interface PlannedLink {
	id: string;
	externalAccountId: string;
	syncStartDate: Day;
	syncMode: SyncMode;
	/** Ask the provider for its Holdings, if it reports them. */
	holdings: boolean;
	target:
		| { kind: "existing"; accountId: string }
		| { kind: "new"; name: string; type: (typeof ACCOUNT_TYPES)[number] };
}

export class BankAccountLinkService {
	constructor(
		private readonly db: LedgerDb,
		private readonly deps: BankAccountLinkServiceDeps = {},
	) {}

	private runnerDeps(): SyncRunnerDeps {
		const vault = requireBankSyncEnabled((this.deps.vault ?? getVault)());
		return {
			vault: () => vault,
			resolveProvider: this.deps.resolveProvider,
			providerDeps: this.deps.providerDeps,
			fxRates: this.deps.fxRates,
		};
	}

	private now() {
		return this.deps.now?.() ?? new Date();
	}

	list(budgetId: string): BankAccountLinkDto[] {
		return listBankAccountLinks(this.db, budgetId);
	}

	/**
	 * Owner only. Links each external account to an existing or new account
	 * and imports its history from the Sync Start Date.
	 */
	async link(
		budgetId: string,
		connectionId: string,
		actorRole: BudgetRole,
		draft: LinkBankAccountsInput,
	): Promise<LinkBankAccountsResult> {
		requireBankSyncOwner(actorRole);
		const deps = this.runnerDeps();
		const input = ledgerInput(linkBankAccountsInput, draft);
		const connection = requireBankConnection(this.db, budgetId, connectionId);
		const now = this.now();
		// Before `planLinks`, whose default Sync Start Date follows the account's
		// latest transaction: posted later, a loan's interest could import twice.
		const ledger = catchUpDuePostings(this.db, budgetId, now);
		const { today } = ledger;
		const planned = this.planLinks(budgetId, connection, input, today);

		const opened = openCredentials(deps.vault(), connection);
		if (!opened.ok) {
			this.db
				.update(bankConnection)
				.set({ status: "reconnect_required", lastError: opened.error })
				.where(eq(bankConnection.id, connection.id))
				.run();
			throw new ServiceError(409, opened.error);
		}
		const provider = resolveSyncProvider(deps, connection.provider);
		const holdingsAccountIds = planned
			.filter((link) => link.holdings && provider.fetchInvestmentsHoldings)
			.map((link) => link.externalAccountId);
		// Balance Only links import no history: they need balances only. Accounts
		// that sync Holdings import none either.
		const importingLinks = planned.filter(
			(link) =>
				importsTransactions(link.syncMode) &&
				!holdingsAccountIds.includes(link.externalAccountId),
		);
		const [start] = importingLinks.map((link) => link.syncStartDate).sort();
		const range = start && start <= today ? { start, end: today } : null;
		const outcome = await fetchSyncRange(
			provider,
			opened.credentials,
			connection.syncState ?? null,
			range,
			{
				transactionAccountIds: importingLinks.map(
					(link) => link.externalAccountId,
				),
				holdingsAccountIds,
			},
		);
		if (!outcome.ok) {
			this.db.transaction((tx) =>
				applySyncResult(tx, { connection, links: [], outcome, now }),
			);
			throw new ServiceError(
				outcome.error.kind === "transient" ? 503 : 422,
				outcome.error.message,
			);
		}

		await cacheHoldingsFxRates(this.db, deps, budgetId, outcome);

		const counts = staleSyncAsConflict(() =>
			this.db.transaction(
				(tx) => {
					// Re-check inside the write: another request may have linked meanwhile.
					this.requireUnlinked(tx, connection.id, planned);
					const created = new Map<string, string>();
					const fetchedLinks: FetchedLink[] = [];
					for (const link of planned) {
						const accountId =
							link.target.kind === "existing"
								? link.target.accountId
								: insertAccount(tx, budgetId, {
										name: link.target.name,
										type: link.target.type,
										onBudget: !isOffBudgetOnlyAccountType(link.target.type),
										notes: null,
										today,
										// Without synced Holdings, a Holdings-mode account would show $0
										// and hide the synced ledger, so value it from the ledger.
										...(isInvestmentAccountType(link.target.type)
											? {
													valuationMode: outcome.holdings?.get(
														link.externalAccountId,
													)
														? ("holdings" as const)
														: ("balance_only" as const),
												}
											: {}),
									});
						if (link.target.kind === "new") created.set(link.id, accountId);
						fetchedLinks.push({ id: link.id, accountId });
						tx.insert(bankAccountLink)
							.values({
								id: link.id,
								bankConnectionId: connection.id,
								accountId,
								externalAccountId: link.externalAccountId,
								syncMode: link.syncMode,
								syncStartDate: link.syncStartDate,
							})
							.run();
						disableAutoInterest(tx, ledger, accountId);
					}
					// A new account's Starting Balance carries the bank's balance:
					// before the sync for Balance Only (so no adjustment is needed),
					// after it otherwise (net of the imported cleared rows).
					const postStartingBalances = (syncMode: SyncMode) => {
						for (const link of planned) {
							const accountId = created.get(link.id);
							const bank = findExternalAccount(
								outcome.result.accounts,
								link.externalAccountId,
							);
							if (accountId && bank && link.syncMode === syncMode) {
								postStartingBalance(
									tx,
									budgetId,
									accountId,
									link,
									bank.balance,
								);
							}
						}
					};
					postStartingBalances("balance_only");
					const counts = applySyncResult(tx, {
						connection,
						links: fetchedLinks,
						outcome,
						now,
					});
					postStartingBalances("transactions_and_balance");
					// The first links' backfill is the connection's first full sync.
					if (!connection.lastSyncedAt) {
						tx.update(bankConnection)
							.set({
								lastSyncedAt: now,
								nextSyncAt: nextScheduledSyncAt(now, connection),
							})
							.where(
								and(
									eq(bankConnection.id, connection.id),
									isNull(bankConnection.lastSyncedAt),
								),
							)
							.run();
					}
					return counts;
				},
				{ behavior: "immediate" },
			),
		);

		const ids = new Set(planned.map((link) => link.id));
		return {
			links: this.list(budgetId).filter((link) => ids.has(link.id)),
			sync: toSyncRunResult(outcome, counts),
		};
	}

	/**
	 * Owner only. Changes a link's Sync Mode; `Balance Only` is for Tracking
	 * Accounts. Leaving `Balance Only` imports only rows dated after today:
	 * the Balance Sync Adjustments already account for earlier ones.
	 */
	setSyncMode(
		budgetId: string,
		connectionId: string,
		linkId: string,
		actorRole: BudgetRole,
		draft: UpdateBankAccountLinkInput,
	): BankAccountLinkDto {
		requireBankSyncOwner(actorRole);
		const { syncMode } = ledgerInput(updateBankAccountLinkInput, draft);
		return this.db.transaction(
			(tx) => {
				const found = tx
					.select({ link: bankAccountLink, account: financialAccount })
					.from(bankAccountLink)
					.innerJoin(
						bankConnection,
						eq(bankConnection.id, bankAccountLink.bankConnectionId),
					)
					.innerJoin(
						financialAccount,
						eq(financialAccount.id, bankAccountLink.accountId),
					)
					.where(
						and(
							eq(bankAccountLink.id, linkId),
							eq(bankConnection.id, connectionId),
							eq(bankConnection.budgetId, budgetId),
						),
					)
					.get();
				if (!found) throw new ServiceError(404, "Linked account not found");
				const { link, account } = found;
				resolveSyncMode(account.type, syncMode);
				if (link.syncMode === syncMode) {
					return toBankAccountLinkDto(link, account);
				}
				// Balance Only records no Pending Transactions.
				if (!importsTransactions(syncMode)) {
					discardPendingTransactions(tx, { accountId: link.accountId });
				}
				const updated = tx
					.update(bankAccountLink)
					.set({
						syncMode,
						...(!importsTransactions(link.syncMode)
							? {
									syncStartDate: addDays(
										budgetToday(tx, budgetId, this.now()),
										1,
									),
								}
							: {}),
					})
					.where(eq(bankAccountLink.id, link.id))
					.returning()
					.get();
				return toBankAccountLinkDto(updated, account);
			},
			{ behavior: "immediate" },
		);
	}

	/**
	 * Sync Now (Owner or Editor), for the whole connection or one linked
	 * account. Starts the sync in the background and answers at once; the
	 * route returns `result`, and `completion` settles when the sync ends.
	 * Throws 429 within the connection's Sync Now cooldown.
	 */
	async syncNow(
		budgetId: string,
		connectionId: string,
		actorRole: BudgetRole,
		{ linkId }: { linkId?: string } = {},
	): Promise<{
		result: SyncNowResult;
		completion: Promise<ConnectionSyncOutcome | null>;
	}> {
		requireWriteRole(actorRole, "Viewers cannot sync Bank Connections");
		const deps = this.runnerDeps();
		requireBankConnection(this.db, budgetId, connectionId);
		if (linkId) this.requireLink(connectionId, linkId);
		const now = this.now();
		const { started, completion } = startManualSync(this.db, connectionId, {
			clock: () => this.now(),
			deps,
			linkIds: linkId ? [linkId] : undefined,
		});
		return {
			result: {
				connection: toBankConnectionDto(
					requireBankConnection(this.db, budgetId, connectionId),
					now,
				),
				started,
			},
			completion,
		};
	}

	private requireLink(connectionId: string, linkId: string) {
		const link = this.db
			.select({ id: bankAccountLink.id })
			.from(bankAccountLink)
			.where(
				and(
					eq(bankAccountLink.id, linkId),
					eq(bankAccountLink.bankConnectionId, connectionId),
				),
			)
			.get();
		if (!link) throw new ServiceError(404, "Linked account not found");
	}

	private planLinks(
		budgetId: string,
		connection: {
			id: string;
			externalAccounts: { externalAccountId: string; currency: string }[];
		},
		input: LinkBankAccountsInput,
		today: Day,
	): PlannedLink[] {
		const budgetRow = this.db
			.select({ currency: budget.currency })
			.from(budget)
			.where(eq(budget.id, budgetId))
			.get();
		const externalIds = input.links.map((link) => link.externalAccountId);
		if (new Set(externalIds).size !== externalIds.length) {
			throw new ServiceError(422, "Each external account can be linked once");
		}
		const existingIds = input.links.flatMap((link) =>
			link.target.kind === "existing" ? [link.target.accountId] : [],
		);
		if (new Set(existingIds).size !== existingIds.length) {
			throw new ServiceError(
				409,
				"An account can be linked to only one external account",
			);
		}
		const accounts = existingIds.length
			? this.db
					.select()
					.from(financialAccount)
					.where(
						and(
							eq(financialAccount.budgetId, budgetId),
							inArray(financialAccount.id, existingIds),
						),
					)
					.all()
			: [];
		if (accounts.length !== existingIds.length) {
			throw new ServiceError(404, "Account not found");
		}
		if (accounts.some((account) => account.closed)) {
			throw new ServiceError(409, "Cannot link a closed account");
		}

		const planned = input.links.map((link): PlannedLink => {
			const external = findExternalAccount(
				connection.externalAccounts,
				link.externalAccountId,
			);
			if (!external) {
				throw new ServiceError(
					404,
					"The bank no longer reports this account. Check the connection and try again.",
				);
			}
			if (budgetRow && external.currency !== budgetRow.currency) {
				throw new ServiceError(
					422,
					`This account is in ${external.currency}, but the budget uses ${budgetRow.currency}`,
				);
			}
			const defaultStart =
				(link.target.kind === "existing"
					? dayAfterLatestTransaction(this.db, link.target.accountId)
					: null) ?? addDays(today, -(DEFAULT_BACKFILL_DAYS - 1));
			const { target } = link;
			const existing =
				target.kind === "existing"
					? accounts.find((account) => account.id === target.accountId)
					: undefined;
			const type = target.kind === "new" ? target.type : existing?.type;
			if (!type) throw new ServiceError(404, "Account not found");
			const syncMode = resolveSyncMode(type, link.syncMode);
			return {
				id: generateId(),
				externalAccountId: link.externalAccountId,
				syncStartDate: link.syncStartDate ?? defaultStart,
				syncMode,
				// A new account whose Owner chose to import transactions is valued
				// from the ledger they land in.
				holdings: existing
					? isHoldingsValuedAccount(existing)
					: isInvestmentAccountType(type) && !importsTransactions(syncMode),
				target: link.target,
			};
		});
		this.requireUnlinked(this.db, connection.id, planned);
		return planned;
	}

	private requireUnlinked(
		db: DbExecutor,
		connectionId: string,
		planned: readonly PlannedLink[],
	) {
		const accountIds = planned.flatMap((link) =>
			link.target.kind === "existing" ? [link.target.accountId] : [],
		);
		const taken = db
			.select({ id: bankAccountLink.id })
			.from(bankAccountLink)
			.where(
				or(
					inArray(bankAccountLink.accountId, accountIds),
					and(
						eq(bankAccountLink.bankConnectionId, connectionId),
						inArray(
							bankAccountLink.externalAccountId,
							planned.map((link) => link.externalAccountId),
						),
					),
				),
			)
			.get();
		if (taken) {
			throw new ServiceError(
				409,
				"This account or external account is already linked",
			);
		}
	}
}

/** A link whose connection changed during its backfill fetch: try again. */
function staleSyncAsConflict<T>(write: () => T): T {
	try {
		return write();
	} catch (error) {
		if (error instanceof StaleSyncError) {
			throw new ServiceError(409, error.message);
		}
		throw error;
	}
}

/**
 * Create New: Starting Balance = bank balance − the imported cleared rows,
 * dated the day before the Sync Start Date, so the cleared balance equals the
 * bank's without double-counting.
 */
function postStartingBalance(
	tx: DbExecutor,
	budgetId: string,
	accountId: string,
	planned: PlannedLink,
	bankBalance: Minor,
) {
	const cleared = tx
		.select({
			total: sql<number>`coalesce(sum(${transaction.amount}), 0)`,
		})
		.from(transaction)
		.where(
			and(eq(transaction.accountId, accountId), eq(transaction.cleared, true)),
		)
		.get();
	const amount = bankBalance - (cleared?.total ?? 0);
	if (amount === 0) return;
	postSystemBalanceEntry(tx, budgetId, {
		accountId,
		date: addDays(planned.syncStartDate, -1),
		amount,
		entryKind: "opening",
	});
}

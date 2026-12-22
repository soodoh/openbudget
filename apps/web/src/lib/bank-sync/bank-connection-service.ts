/**
 * Bank Connection lifecycle: connect, health check, Reconnect, Disconnect.
 *
 * Credentials go into the vault on the way in and are opened only for a
 * provider call; `toBankConnectionDto` is the one mapper to the client shape
 * and never includes them or the opaque `syncState`. All provider I/O runs
 * before any database write.
 */
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { bankConnection } from "@/db/schema";
import { requireBankSyncEnabled } from "@/lib/bank-sync/availability";
import type { AccountHoldings } from "@/lib/bank-sync/holdings-sync";
import { requireBankSyncOwner } from "@/lib/bank-sync/permissions";
import {
	getBankSyncProvider,
	type ProviderDeps,
} from "@/lib/bank-sync/providers";
import {
	createPlaidLinkToken,
	createPlaidProvider,
	type PlaidInvestmentsHoldingsResult,
} from "@/lib/bank-sync/providers/plaid";
import { nextScheduledSyncAt } from "@/lib/bank-sync/sync-timing";
import {
	type BankSyncProvider,
	BankSyncProviderError,
	type FetchResult,
} from "@/lib/bank-sync/types";
import {
	type BankConnectionDto,
	type ConnectBankInput,
	type CreatePlaidLinkTokenInput,
	type PlaidLinkTokenDto,
	type ReconnectBankInput,
	type ReconnectSessionDto,
	SYNC_INTERVAL_OPTIONS,
	type UpdateBankConnectionScheduleInput,
} from "@/lib/contracts/bank-sync";
import {
	BANK_SYNC_PROVIDERS,
	type BankConnectionStatus,
	type BudgetRole,
	PLAID_ENVIRONMENTS,
} from "@/lib/contracts/common";
import { getVault, type Vault, VaultError } from "@/lib/crypto/vault";
import { generateId } from "@/lib/id";
import {
	type DbExecutor,
	type LedgerDb,
	ledgerInput,
	requireBudget,
	requireWriteRole,
	ServiceError,
} from "@/lib/services/payee-service";

export type BankConnectionRow = typeof bankConnection.$inferSelect;

const MAX_SETUP_PAYLOAD_CHARS = 65_536;
const setupToken = z
	.string()
	.trim()
	.min(1, "Enter a Setup Token")
	.max(MAX_SETUP_PAYLOAD_CHARS);
export const connectBankInput: z.ZodType<ConnectBankInput> = z.object({
	provider: z.enum(BANK_SYNC_PROVIDERS),
	setupToken,
});
export const reconnectBankInput: z.ZodType<ReconnectBankInput> = z.object({
	setupToken: setupToken.optional(),
});
export const createPlaidLinkTokenInput: z.ZodType<CreatePlaidLinkTokenInput> =
	z.object({
		clientId: z.string().trim().min(1, "Enter your Plaid client_id").max(256),
		secret: z.string().trim().min(1, "Enter your Plaid secret").max(256),
		environment: z.enum(PLAID_ENVIRONMENTS),
	});
export const updateScheduleInput: z.ZodType<UpdateBankConnectionScheduleInput> =
	z.object({
		syncIntervalMinutes: z.union(
			SYNC_INTERVAL_OPTIONS.map((minutes) => z.literal(minutes)),
			{ error: "Choose one of the offered sync frequencies" },
		),
	});

export interface BankConnectionServiceDeps {
	vault?: () => Vault;
	provider?: ProviderDeps;
}

/** The only mapper from a stored Bank Connection to the client shape. */
export function toBankConnectionDto(
	row: BankConnectionRow,
	now: Date = new Date(),
): BankConnectionDto {
	return {
		id: row.id,
		provider: row.provider,
		displayName: row.displayName,
		status: row.status,
		lastError: row.lastError,
		externalAccounts: row.externalAccounts,
		providerErrors: row.providerErrors,
		syncIntervalMinutes: row.syncIntervalMinutes,
		lastSyncedAt: row.lastSyncedAt?.toISOString() ?? null,
		nextSyncAt: row.nextSyncAt?.toISOString() ?? null,
		syncing: row.lockedUntil !== null && row.lockedUntil > now,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

export function listBankConnections(
	db: DbExecutor,
	budgetId: string,
): BankConnectionDto[] {
	return db
		.select()
		.from(bankConnection)
		.where(eq(bankConnection.budgetId, budgetId))
		.orderBy(asc(bankConnection.createdAt), asc(bankConnection.id))
		.all()
		.map((row) => toBankConnectionDto(row));
}

export function requireBankConnection(
	db: DbExecutor,
	budgetId: string,
	connectionId: string,
): BankConnectionRow {
	const row = db
		.select()
		.from(bankConnection)
		.where(
			and(
				eq(bankConnection.id, connectionId),
				eq(bankConnection.budgetId, budgetId),
			),
		)
		.get();
	if (!row) throw new ServiceError(404, "Bank Connection not found");
	return row;
}

/** What a provider fetch did to a connection's health. */
export type ProviderFetchOutcome =
	| {
			ok: true;
			result: FetchResult;
			/**
			 * What each external account asked for Holdings reported, or null when
			 * the provider could not supply them. Absent accounts were not asked.
			 */
			holdings?: ReadonlyMap<string, AccountHoldings | null>;
	  }
	| { ok: false; error: BankSyncProviderError };

/** Status a failed provider call leaves the connection in. */
export function statusForProviderError(
	error: BankSyncProviderError,
): BankConnectionStatus {
	return error.kind === "auth" ? "reconnect_required" : "error";
}

/**
 * Health fields to write after a provider fetch: a success clears the error
 * and replaces the reported accounts and errlist; a failure keeps the last
 * known accounts. Shared with the sync runner.
 */
export function connectionHealth(outcome: ProviderFetchOutcome) {
	if (!outcome.ok) {
		return {
			status: statusForProviderError(outcome.error),
			lastError: outcome.error.message,
		};
	}
	return {
		status: "active" as const,
		lastError: null,
		externalAccounts: outcome.result.accounts.map((account) => ({
			externalAccountId: account.externalAccountId,
			name: account.name,
			institution: account.institution,
			currency: account.currency,
			balance: account.balance,
			balanceDate: account.balanceDate,
		})),
		providerErrors: outcome.result.providerErrors,
	};
}

async function fetchAccounts(
	provider: BankSyncProvider,
	credentials: string,
	syncState: unknown,
): Promise<ProviderFetchOutcome> {
	try {
		return {
			ok: true,
			result: await provider.fetch({
				credentials,
				syncState,
				balancesOnly: true,
			}),
		};
	} catch (error) {
		if (error instanceof BankSyncProviderError) return { ok: false, error };
		throw error;
	}
}

/** Maps a setup or reconnect failure to an HTTP error. */
async function runProviderCall<T>(call: () => Promise<T>): Promise<T> {
	try {
		return await call();
	} catch (error) {
		if (error instanceof BankSyncProviderError) {
			throw new ServiceError(
				error.kind === "transient" ? 503 : 422,
				error.message,
			);
		}
		throw error;
	}
}

function claimCredentials(provider: BankSyncProvider, token: string) {
	return runProviderCall(() => provider.connect(token));
}

/** Opens the connection's credentials; a key problem means Reconnect. */
export function openCredentials(
	vault: Vault,
	connection: Pick<BankConnectionRow, "encryptedCredentials">,
): { ok: true; credentials: string } | { ok: false; error: string } {
	try {
		return {
			ok: true,
			credentials: vault.open(connection.encryptedCredentials),
		};
	} catch (error) {
		if (!(error instanceof VaultError)) throw error;
		return {
			ok: false,
			error:
				"The saved credentials can no longer be decrypted. Reconnect to continue.",
		};
	}
}

function requireOpenCredentials(
	vault: Vault,
	connection: Pick<BankConnectionRow, "encryptedCredentials">,
): string {
	const opened = openCredentials(vault, connection);
	if (!opened.ok) {
		throw new ServiceError(
			409,
			"The saved credentials can no longer be decrypted. Reconnect with fresh credentials to continue.",
		);
	}
	return opened.credentials;
}

export class BankConnectionService {
	constructor(
		private readonly db: LedgerDb,
		private readonly deps: BankConnectionServiceDeps = {},
	) {}

	private vault(): Vault {
		return requireBankSyncEnabled((this.deps.vault ?? getVault)());
	}

	private provider(row: Pick<BankConnectionRow, "provider">) {
		return getBankSyncProvider(row.provider, this.deps.provider);
	}

	list(budgetId: string): BankConnectionDto[] {
		return listBankConnections(this.db, budgetId);
	}

	async connect(
		budgetId: string,
		actorRole: BudgetRole,
		input: ConnectBankInput,
	): Promise<BankConnectionDto> {
		requireBankSyncOwner(actorRole);
		const vault = this.vault();
		requireBudget(this.db, budgetId);
		const provider = this.provider(input);
		const { credentials, displayName } = await claimCredentials(
			provider,
			input.setupToken,
		);
		// The token is spent now, so keep the connection even if this fails.
		const outcome = await fetchAccounts(provider, credentials, null);
		const row = this.db
			.insert(bankConnection)
			.values({
				id: generateId(),
				budgetId,
				provider: provider.id,
				displayName,
				encryptedCredentials: vault.seal(credentials),
				...connectionHealth(outcome),
			})
			.returning()
			.get();
		return toBankConnectionDto(row);
	}

	/** Owner only: creates an initial Plaid Link token using BYO Plaid credentials. */
	async createPlaidLinkToken(
		budgetId: string,
		actorRole: BudgetRole,
		draft: CreatePlaidLinkTokenInput,
	): Promise<PlaidLinkTokenDto> {
		requireBankSyncOwner(actorRole);
		this.vault();
		requireBudget(this.db, budgetId);
		const input = ledgerInput(createPlaidLinkTokenInput, draft);
		return runProviderCall(() =>
			createPlaidLinkToken(
				{
					mode: "initial",
					clientId: input.clientId,
					secret: input.secret,
					environment: input.environment,
					clientUserId: budgetId,
				},
				this.deps.provider,
			),
		);
	}

	/**
	 * Owner only: prepares non-secret Update Mode widget config (Plaid Link
	 * Update Mode token or Teller Connect enrollment metadata) from the vault.
	 */
	async createReconnectSession(
		budgetId: string,
		connectionId: string,
		actorRole: BudgetRole,
	): Promise<ReconnectSessionDto> {
		requireBankSyncOwner(actorRole);
		const vault = this.vault();
		const existing = requireBankConnection(this.db, budgetId, connectionId);
		const provider = this.provider(existing);
		if (!provider.createReconnectSession) {
			throw new ServiceError(
				422,
				"This Bank Connection reconnects with a new Setup Token",
			);
		}
		const credentials = requireOpenCredentials(vault, existing);
		const createSession = provider.createReconnectSession;
		return runProviderCall(() =>
			createSession({ credentials, clientUserId: budgetId }),
		);
	}

	/** Replaces or re-validates credentials while preserving connection identity and cursor state. */
	async reconnect(
		budgetId: string,
		connectionId: string,
		actorRole: BudgetRole,
		draft: ReconnectBankInput,
	): Promise<BankConnectionDto> {
		requireBankSyncOwner(actorRole);
		const vault = this.vault();
		const input = ledgerInput(reconnectBankInput, draft);
		const existing = requireBankConnection(this.db, budgetId, connectionId);
		const provider = this.provider(existing);
		const opened = openCredentials(vault, existing);
		const existingCredentials = opened.ok ? opened.credentials : null;

		let nextCredentials: string | null;
		let nextSyncState: unknown = existing.syncState ?? null;
		if (provider.reconnect) {
			const reconnectProvider = provider.reconnect;
			const resolved = await runProviderCall(() =>
				reconnectProvider({
					existingCredentials,
					existingSyncState: existing.syncState ?? null,
					setupInput: input.setupToken,
				}),
			);
			nextCredentials = resolved.credentials;
			nextSyncState = resolved.nextSyncState;
		} else {
			if (!input.setupToken) {
				throw new ServiceError(422, "Enter a Setup Token to reconnect");
			}
			nextCredentials = (await claimCredentials(provider, input.setupToken))
				.credentials;
		}

		const activeCredentials =
			nextCredentials ?? requireOpenCredentials(vault, existing);
		const outcome = await fetchAccounts(
			provider,
			activeCredentials,
			nextSyncState,
		);
		const saved = this.save(budgetId, connectionId, {
			...(nextCredentials !== null
				? { encryptedCredentials: vault.seal(nextCredentials) }
				: {}),
			syncState: nextSyncState,
			...connectionHealth(outcome),
		});
		if (nextCredentials === null && !outcome.ok) {
			throw new ServiceError(
				outcome.error.kind === "transient" ? 503 : 422,
				outcome.error.message,
			);
		}
		return saved;
	}

	/** Re-reads the provider's account list and records the connection's health. */
	async refresh(
		budgetId: string,
		connectionId: string,
		actorRole: BudgetRole,
	): Promise<BankConnectionDto> {
		requireWriteRole(actorRole, "Viewers cannot check Bank Connections");
		const vault = this.vault();
		const existing = requireBankConnection(this.db, budgetId, connectionId);
		const opened = openCredentials(vault, existing);
		if (!opened.ok) {
			return this.save(budgetId, connectionId, {
				status: "reconnect_required",
				lastError: opened.error,
			});
		}
		const outcome = await fetchAccounts(
			this.provider(existing),
			opened.credentials,
			existing.syncState ?? null,
		);
		return this.save(budgetId, connectionId, connectionHealth(outcome));
	}

	/**
	 * Opens a Plaid Bank Connection's credentials in the service layer and
	 * fetches normalized `/investments/holdings/get` accounts and Holdings.
	 */
	async fetchPlaidInvestmentsHoldings(
		budgetId: string,
		connectionId: string,
		actorRole: BudgetRole,
		externalAccountIds?: readonly string[],
	): Promise<PlaidInvestmentsHoldingsResult> {
		requireWriteRole(actorRole, "Viewers cannot sync Bank Connections");
		const vault = this.vault();
		const existing = requireBankConnection(this.db, budgetId, connectionId);
		if (existing.provider !== "plaid") {
			throw new ServiceError(
				422,
				"Investment holdings sync requires a Plaid Bank Connection",
			);
		}
		const credentials = requireOpenCredentials(vault, existing);
		return runProviderCall(() =>
			createPlaidProvider(this.deps.provider).fetchInvestmentsHoldings({
				credentials,
				externalAccountIds,
			}),
		);
	}

	/**
	 * Owner only. Changes how often the connection syncs and moves its next
	 * scheduled sync to the last sync plus the new interval (a connection
	 * retrying after failures keeps its retry time).
	 */
	updateSchedule(
		budgetId: string,
		connectionId: string,
		actorRole: BudgetRole,
		draft: UpdateBankConnectionScheduleInput,
	): BankConnectionDto {
		requireBankSyncOwner(actorRole);
		const { syncIntervalMinutes } = ledgerInput(updateScheduleInput, draft);
		const existing = requireBankConnection(this.db, budgetId, connectionId);
		const reschedule =
			existing.lastSyncedAt && existing.consecutiveFailures === 0;
		return this.save(budgetId, connectionId, {
			syncIntervalMinutes,
			...(reschedule && existing.lastSyncedAt
				? {
						nextSyncAt: nextScheduledSyncAt(existing.lastSyncedAt, {
							syncIntervalMinutes,
							jitterOffsetMinutes: existing.jitterOffsetMinutes,
						}),
					}
				: {}),
		});
	}

	/** Removes the connection; ledger transactions are never touched. */
	disconnect(budgetId: string, connectionId: string, actorRole: BudgetRole) {
		requireBankSyncOwner(actorRole);
		requireBankConnection(this.db, budgetId, connectionId);
		this.db
			.delete(bankConnection)
			.where(
				and(
					eq(bankConnection.id, connectionId),
					eq(bankConnection.budgetId, budgetId),
				),
			)
			.run();
	}

	private save(
		budgetId: string,
		connectionId: string,
		values: Partial<typeof bankConnection.$inferInsert>,
	): BankConnectionDto {
		const row = this.db
			.update(bankConnection)
			.set(values)
			.where(
				and(
					eq(bankConnection.id, connectionId),
					eq(bankConnection.budgetId, budgetId),
				),
			)
			.returning()
			.get();
		// Disconnected while the provider call was in flight.
		if (!row) throw new ServiceError(404, "Bank Connection not found");
		return toBankConnectionDto(row);
	}
}

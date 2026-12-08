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
import { requireBankSyncOwner } from "@/lib/bank-sync/permissions";
import {
	getBankSyncProvider,
	type ProviderDeps,
} from "@/lib/bank-sync/providers";
import { nextScheduledSyncAt } from "@/lib/bank-sync/sync-timing";
import {
	type BankSyncProvider,
	BankSyncProviderError,
	type FetchResult,
} from "@/lib/bank-sync/types";
import {
	type BankConnectionDto,
	type ConnectBankInput,
	type ReconnectBankInput,
	SYNC_INTERVAL_OPTIONS,
	type UpdateBankConnectionScheduleInput,
} from "@/lib/contracts/bank-sync";
import {
	BANK_SYNC_PROVIDERS,
	type BankConnectionStatus,
	type BudgetRole,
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

const setupToken = z.string().trim().min(1, "Enter a Setup Token").max(4096);
export const connectBankInput: z.ZodType<ConnectBankInput> = z.object({
	provider: z.enum(BANK_SYNC_PROVIDERS),
	setupToken,
});
export const reconnectBankInput: z.ZodType<ReconnectBankInput> = z.object({
	setupToken,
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
	| { ok: true; result: FetchResult }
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

/** Maps a setup failure (nothing saved yet) to an HTTP error. */
async function claimCredentials(
	provider: BankSyncProvider,
	setupToken: string,
) {
	try {
		return await provider.connect(setupToken);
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

	/** Replaces the credentials but keeps the connection's identity and state. */
	async reconnect(
		budgetId: string,
		connectionId: string,
		actorRole: BudgetRole,
		input: ReconnectBankInput,
	): Promise<BankConnectionDto> {
		requireBankSyncOwner(actorRole);
		const vault = this.vault();
		const existing = requireBankConnection(this.db, budgetId, connectionId);
		const provider = this.provider(existing);
		const { credentials } = await claimCredentials(provider, input.setupToken);
		const outcome = await fetchAccounts(
			provider,
			credentials,
			existing.syncState ?? null,
		);
		return this.save(budgetId, connectionId, {
			encryptedCredentials: vault.seal(credentials),
			...connectionHealth(outcome),
		});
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
		let credentials: string;
		try {
			credentials = vault.open(existing.encryptedCredentials);
		} catch (error) {
			if (!(error instanceof VaultError)) throw error;
			return this.save(budgetId, connectionId, {
				status: "reconnect_required",
				lastError:
					"The saved credentials can no longer be decrypted. Reconnect to continue.",
			});
		}
		const outcome = await fetchAccounts(
			this.provider(existing),
			credentials,
			existing.syncState ?? null,
		);
		return this.save(budgetId, connectionId, connectionHealth(outcome));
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

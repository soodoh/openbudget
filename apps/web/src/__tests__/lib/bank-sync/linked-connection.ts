import * as schema from "@/db/schema";
import { BankAccountLinkService } from "@/lib/bank-sync/account-link-service";
import { listBankConnections } from "@/lib/bank-sync/bank-connection-service";
import type { SyncRunnerDeps } from "@/lib/bank-sync/sync-runner";
import { createVault } from "@/lib/crypto/vault";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../../test-utils";
import { fakeProvider, providerAccount } from "./fake-provider";

const KEY = "q6iY8wF0r5bJ1m4v2Zs7Tn9cXeL3dKpQhRjUoGaWbEY=";

/**
 * A Budget with one SimpleFIN Bank Connection (jitter offset 7 minutes) whose
 * external accounts are linked to new accounts at `linkedAt`, behind a fake
 * provider. The fake's request log starts empty after linking.
 */
export async function linkedConnection({
	linkedAt,
	externalAccountIds = ["ACT-1"],
}: {
	linkedAt: Date;
	externalAccountIds?: string[];
}) {
	const db = createTestDb();
	db.insert(schema.user)
		.values({ id: "owner", name: "Owner", email: "owner@example.com" })
		.run();
	db.insert(schema.budget)
		.values({ id: "budget", name: "Household", createdBy: "owner" })
		.run();
	const vault = createVault({ OPENBUDGET_ENCRYPTION_KEY: KEY });
	const bank = fakeProvider({
		accounts: externalAccountIds.map((externalAccountId) =>
			providerAccount({ externalAccountId, name: externalAccountId }),
		),
	});
	db.insert(schema.bankConnection)
		.values({
			id: "connection",
			budgetId: "budget",
			provider: "simplefin",
			displayName: "SimpleFIN (bridge.example.com)",
			encryptedCredentials: vault.seal("https://u:p@bridge.example.com/sf"),
			jitterOffsetMinutes: 7,
			externalAccounts: bank.state.accounts.map((account) => ({
				externalAccountId: account.externalAccountId,
				name: account.name,
				institution: account.institution,
				currency: account.currency,
				balance: account.balance,
				balanceDate: account.balanceDate,
			})),
		})
		.run();
	const deps: SyncRunnerDeps = {
		vault: () => vault,
		resolveProvider: () => bank.provider,
	};
	const { links } = await new BankAccountLinkService(db, {
		...deps,
		now: () => linkedAt,
	}).link("budget", "connection", "owner", {
		links: externalAccountIds.map((externalAccountId) => ({
			externalAccountId,
			target: {
				kind: "new" as const,
				name: `Account ${externalAccountId}`,
				type: "checking" as const,
			},
			syncStartDate: "2025-11-01",
		})),
	});
	bank.requests.length = 0;

	return {
		db,
		vault,
		bank,
		deps,
		links,
		/** The connection as clients see it. */
		connection: () => listBankConnections(db, "budget")[0],
		setConnection: (
			values: Partial<typeof schema.bankConnection.$inferInsert>,
		) => db.update(schema.bankConnection).set(values).run(),
		/** Sorted external ids of the synced rows in an account. */
		syncedIds: (accountId: string) =>
			new TransactionService(db)
				.list("budget", { accountId })
				.transactions.flatMap((row) => row.externalTransactionId ?? [])
				.sort(),
	};
}
